// @vitest-environment node

import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app, { type Env } from "./index";
import { encodePbkdf2Hash } from "./security";

const ORIGIN = "https://potion.test";
const BOOTSTRAP_PASSWORD = "bootstrap correct horse battery staple";
const OWNER_PASSWORD = "owner correct horse battery staple";
const EDITOR_PASSWORD = "editor correct horse battery staple";
const VIEWER_PASSWORD = "viewer correct horse battery staple";

function migrationStatements(source: string): string[] {
  const statements: string[] = [];
  let current = "";
  let insideTrigger = false;
  for (const line of source.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("--")) continue;
    if (/^CREATE TRIGGER\b/i.test(trimmed)) insideTrigger = true;
    current += `${line}\n`;
    if ((insideTrigger && /^END;$/i.test(trimmed)) || (!insideTrigger && trimmed.endsWith(";"))) {
      statements.push(current.trim());
      current = "";
      insideTrigger = false;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

function request(path: string, init: RequestInit | undefined, env: Env) {
  return app.request(`${ORIGIN}${path}`, init, env);
}

function mutation(method: string, body?: unknown, cookie?: string): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

function sessionCookie(response: Response): string {
  const cookie = response.headers.get("Set-Cookie")?.split(";")[0];
  expect(cookie).toContain("potion_session=");
  return cookie!;
}

describe("Potion Worker collaboration routes", () => {
  let miniflare: Miniflare;
  let env: Env;
  let ownerCookie = "";
  let editorCookie = "";
  let viewerCookie = "";
  let pageId = "";
  let pageSlug = "";

  beforeAll(async () => {
    miniflare = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('asset') } }", d1Databases: { DB: "potion-test" } });
    const database = await miniflare.getD1Database("DB");
    for (const migrationPath of ["migrations/0001_potion.sql", "migrations/0002_workspace_settings.sql", "migrations/0003_collaboration.sql", "migrations/0004_collections.sql"]) {
      const migration = await readFile(migrationPath, "utf8");
      for (const statement of migrationStatements(migration)) await database.prepare(statement).run();
    }
    env = {
      ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } as unknown as Fetcher,
      DB: database,
      BOOTSTRAP_PASSWORD_HASH: await encodePbkdf2Hash(BOOTSTRAP_PASSWORD, new Uint8Array(16).fill(7), 10_000),
      SESSION_SECRET: "integration-test-session-secret-with-enough-entropy",
    };
  });

  afterAll(async () => { await miniflare.dispose(); });

  it("bootstraps exactly one owner and reports the bound session", async () => {
    const initial = await request("/api/session", undefined, env);
    expect(await initial.json()).toEqual({ authenticated: false, bootstrapRequired: true, user: null });

    const bootstrap = await request("/api/bootstrap", mutation("POST", {
      bootstrapPassword: BOOTSTRAP_PASSWORD, username: "owner", displayName: "Owner", email: "owner@example.test", password: OWNER_PASSWORD,
    }), env);
    expect(bootstrap.status).toBe(200);
    ownerCookie = sessionCookie(bootstrap);
    expect(await bootstrap.json()).toMatchObject({ authenticated: true, bootstrapRequired: false, user: { username: "owner", role: "owner" } });

    const replay = await request("/api/bootstrap", mutation("POST", {
      bootstrapPassword: BOOTSTRAP_PASSWORD, username: "owner-two", password: OWNER_PASSWORD,
    }), env);
    expect(replay.status).toBe(409);

    const session = await request("/api/session", { headers: { Cookie: ownerCookie } }, env);
    expect(await session.json()).toMatchObject({ authenticated: true, bootstrapRequired: false, user: { username: "owner", role: "owner" } });
    const stored = await env.DB.prepare("SELECT password_hash FROM users WHERE username = 'owner'").first<{ password_hash: string }>();
    expect(stored?.password_hash).not.toContain(OWNER_PASSWORD);
  });

  it("uses account login after bootstrap and rejects passphrase-only login", async () => {
    const missingIdentifier = await request("/api/session/login", mutation("POST", { password: OWNER_PASSWORD }), env);
    expect(missingIdentifier.status).toBe(401);
    const login = await request("/api/session/login", mutation("POST", { identifier: "owner@example.test", password: OWNER_PASSWORD }), env);
    expect(login.status).toBe(200);
    ownerCookie = sessionCookie(login);
  });

  it("rejects cross-origin and provenance-free mutations", async () => {
    const crossOrigin = await request("/api/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: ownerCookie, Origin: "https://attacker.test" },
      body: JSON.stringify({ title: "Cross origin" }),
    }, env);
    expect(crossOrigin.status).toBe(403);

    const missingProvenance = await request("/api/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: ownerCookie },
      body: JSON.stringify({ title: "Missing provenance" }),
    }, env);
    expect(missingProvenance.status).toBe(403);
  });

  it("keeps pages private, searchable, revision-aware, and writable by editors", async () => {
    expect((await request("/api/pages", undefined, env)).status).toBe(401);
    const created = await request("/api/pages", mutation("POST", {
      title: "Integration page", document: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Private draft" }] }] },
    }, ownerCookie), env);
    expect(created.status).toBe(201);
    const page = await created.json() as { id: string; slug: string; revision: number };
    pageId = page.id;
    pageSlug = page.slug;
    expect((await request(`/p/${pageSlug}`, undefined, env)).status).toBe(404);

    const search = await request("/api/search?q=Private", { headers: { Cookie: ownerCookie } }, env);
    expect((await search.json() as Array<{ id: string }>).map((result) => result.id)).toContain(pageId);
    const stale = await request(`/api/pages/${pageId}`, mutation("PATCH", { title: "Stale", expectedRevision: 99 }, ownerCookie), env);
    expect(stale.status).toBe(409);

    const competingDocuments = ["Private draft from A", "Private draft from B"].map((text) => ({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    }));
    const competing = await Promise.all(competingDocuments.map((document) => request(`/api/pages/${pageId}`, mutation("PATCH", {
      title: "Integration page",
      document,
      expectedRevision: page.revision,
    }, ownerCookie), env)));
    expect(competing.map((response) => response.status).sort()).toEqual([200, 409]);
  });

  it("enforces owner/editor/viewer permissions and optional unconfigured email", async () => {
    const invitation = await request("/api/workspace/invitations", mutation("POST", {
      role: "editor", email: "editor@example.test", sendEmail: true, expiresInHours: 24,
    }, ownerCookie), env);
    expect(invitation.status).toBe(201);
    const invitationBody = await invitation.json() as { inviteUrl: string; delivery: string; invitation: { id: string } };
    expect(invitationBody.delivery).toBe("not_configured");
    expect(invitationBody.inviteUrl).toMatch(/\/invite#[a-f0-9]{64}$/);
    const invitationToken = invitationBody.inviteUrl.split("#")[1]!;
    expect(JSON.stringify(invitationBody.invitation)).not.toContain(invitationToken);

    const preview = await request("/api/invitations/preview", mutation("POST", { token: invitationToken }), env);
    expect(await preview.json()).toMatchObject({ valid: true, role: "editor" });
    const accepted = await request("/api/invitations/accept", mutation("POST", {
      token: invitationToken, username: "editor", displayName: "Editor", email: "editor@example.test", password: EDITOR_PASSWORD,
    }), env);
    expect(accepted.status).toBe(201);
    editorCookie = sessionCookie(accepted);
    const replay = await request("/api/invitations/accept", mutation("POST", {
      token: invitationToken, username: "editor2", password: EDITOR_PASSWORD,
    }), env);
    expect(replay.status).toBe(410);

    const editorCreate = await request("/api/pages", mutation("POST", { title: "Editor page" }, editorCookie), env);
    expect(editorCreate.status).toBe(201);
    expect((await request(`/api/pages/${pageId}/publish`, mutation("POST", undefined, editorCookie), env)).status).toBe(403);
    expect((await request("/api/workspace", mutation("PUT", { name: "Nope", useCase: "work" }, editorCookie), env)).status).toBe(403);

    const viewerInvite = await request("/api/workspace/invitations", mutation("POST", { role: "viewer", expiresInHours: 24 }, ownerCookie), env);
    const viewerToken = ((await viewerInvite.json()) as { inviteUrl: string }).inviteUrl.split("#")[1]!;
    const viewerAccepted = await request("/api/invitations/accept", mutation("POST", { token: viewerToken, username: "viewer", password: VIEWER_PASSWORD }), env);
    viewerCookie = sessionCookie(viewerAccepted);
    expect((await request("/api/pages", mutation("POST", { title: "Nope" }, viewerCookie), env)).status).toBe(403);
    expect((await request("/api/search?q=Private", { headers: { Cookie: viewerCookie } }, env)).status).toBe(200);
  });

  it("supports typed, paginated collection rows and saved views across roles", async () => {
    expect((await request("/api/collections", undefined, env)).status).toBe(401);
    const created = await request("/api/collections", mutation("POST", { name: "Product roadmap", description: "Small V2 collection" }, ownerCookie), env);
    expect(created.status).toBe(201);
    const collection = await created.json() as {
      id: string;
      properties: Array<{ id: string; type: string; options: Array<{ id: string }> }>;
      views: Array<{ id: string; type: string }>;
    };
    const statusProperty = collection.properties[0]!;
    expect(statusProperty).toMatchObject({ type: "select" });
    expect(collection.views).toMatchObject([{ type: "table" }]);
    const renamed = await request(`/api/collections/${collection.id}`, mutation("PATCH", { name: "Product roadmap 2026" }, editorCookie), env);
    expect(await renamed.json()).toMatchObject({ name: "Product roadmap 2026" });

    const viewerRead = await request(`/api/collections/${collection.id}`, { headers: { Cookie: viewerCookie } }, env);
    expect(viewerRead.status).toBe(200);
    expect((await request("/api/collections", mutation("POST", { name: "Viewer collection" }, viewerCookie), env)).status).toBe(403);

    const estimateResponse = await request(`/api/collections/${collection.id}/properties`, mutation("POST", { name: "Estimate", type: "number" }, editorCookie), env);
    expect(estimateResponse.status).toBe(201);
    const estimate = await estimateResponse.json() as { id: string };
    const renamedEstimate = await request(`/api/collections/${collection.id}/properties/${estimate.id}`, mutation("PATCH", { name: "Points" }, ownerCookie), env);
    expect(await renamedEstimate.json()).toMatchObject({ name: "Points", type: "number" });

    const firstRowResponse = await request(`/api/collections/${collection.id}/rows`, mutation("POST", {
      title: "Ship collections",
      values: { [statusProperty.id]: "in_progress", [estimate.id]: 5 },
    }, ownerCookie), env);
    expect(firstRowResponse.status).toBe(201);
    const firstRow = await firstRowResponse.json() as { id: string; page: { id: string }; values: Record<string, unknown> };
    expect(firstRow.values).toMatchObject({ [statusProperty.id]: "in_progress", [estimate.id]: 5 });

    for (const title of ["Audit views", "Deploy V2"]) {
      expect((await request(`/api/collections/${collection.id}/rows`, mutation("POST", { title }, editorCookie), env)).status).toBe(201);
    }
    const firstPage = await request(`/api/collections/${collection.id}/rows?limit=2`, { headers: { Cookie: viewerCookie } }, env);
    const firstPageBody = await firstPage.json() as { rows: unknown[]; nextCursor: string | null };
    expect(firstPageBody.rows).toHaveLength(2);
    expect(firstPageBody.nextCursor).toBe("2");
    const secondPage = await request(`/api/collections/${collection.id}/rows?limit=2&cursor=${firstPageBody.nextCursor}`, { headers: { Cookie: viewerCookie } }, env);
    expect((await secondPage.json() as { rows: unknown[]; nextCursor: string | null })).toMatchObject({ rows: [expect.any(Object)], nextCursor: null });

    const invalidSelect = await request(`/api/collections/${collection.id}/rows/${firstRow.id}`, mutation("PATCH", {
      values: { [statusProperty.id]: "not-an-option" },
    }, ownerCookie), env);
    expect(invalidSelect.status).toBe(400);

    const listView = await request(`/api/collections/${collection.id}/views`, mutation("POST", { name: "List", type: "list" }, ownerCookie), env);
    expect(listView.status).toBe(201);
    const listViewBody = await listView.json() as { id: string };
    const updatedListView = await request(`/api/collections/${collection.id}/views/${listViewBody.id}`, mutation("PATCH", {
      config: { visiblePropertyIds: [statusProperty.id], groupPropertyId: null, filter: { propertyId: statusProperty.id, operator: "equals", value: "in_progress" }, sort: { propertyId: "title", direction: "asc" } },
    }, editorCookie), env);
    expect(await updatedListView.json()).toMatchObject({ config: { filter: { value: "in_progress" }, sort: { propertyId: "title" } } });
    const boardView = await request(`/api/collections/${collection.id}/views`, mutation("POST", {
      name: "Board",
      type: "board",
      config: { visiblePropertyIds: [statusProperty.id, estimate.id], groupPropertyId: statusProperty.id, filter: null, sort: { propertyId: estimate.id, direction: "desc" } },
    }, ownerCookie), env);
    expect(await boardView.json()).toMatchObject({ type: "board", config: { groupPropertyId: statusProperty.id } });

    const secondCollectionResponse = await request("/api/collections", mutation("POST", { name: "Other collection" }, editorCookie), env);
    const secondCollection = await secondCollectionResponse.json() as { id: string; properties: Array<{ id: string }> };
    const crossProperty = await request(`/api/collections/${collection.id}/rows/${firstRow.id}`, mutation("PATCH", {
      values: { [secondCollection.properties[0]!.id]: "done" },
    }, ownerCookie), env);
    expect(crossProperty.status).toBe(400);
    expect((await request(`/api/collections/${secondCollection.id}/rows/${firstRow.id}`, mutation("PATCH", { title: "Wrong collection" }, ownerCookie), env)).status).toBe(404);

    const removed = await request(`/api/collections/${collection.id}/rows/${firstRow.id}`, mutation("DELETE", undefined, ownerCookie), env);
    expect(removed.status).toBe(200);
    expect(await env.DB.prepare("SELECT is_archived FROM pages WHERE id = ?1").bind(firstRow.page.id).first()).toEqual({ is_archived: 1 });

    const deletedProperty = await request(`/api/collections/${collection.id}/properties/${estimate.id}`, mutation("DELETE", undefined, ownerCookie), env);
    expect(deletedProperty.status).toBe(200);
    const afterDelete = await request(`/api/collections/${collection.id}`, { headers: { Cookie: ownerCookie } }, env);
    const afterDeleteBody = await afterDelete.json() as { properties: Array<{ id: string }>; views: Array<{ config: unknown }> };
    expect(afterDeleteBody.properties.map((property) => property.id)).not.toContain(estimate.id);
    expect(JSON.stringify(afterDeleteBody.views)).not.toContain(estimate.id);
  });

  it("supports invitation revocation and expiry without exposing stored hashes", async () => {
    const revoked = await request("/api/workspace/invitations", mutation("POST", { role: "viewer", expiresInHours: 24 }, ownerCookie), env);
    const revokedBody = await revoked.json() as { invitation: { id: string }; inviteUrl: string };
    const revoke = await request(`/api/workspace/invitations/${revokedBody.invitation.id}`, mutation("DELETE", undefined, ownerCookie), env);
    expect(revoke.status).toBe(200);
    const revokedPreview = await request("/api/invitations/preview", mutation("POST", { token: revokedBody.inviteUrl.split("#")[1] }), env);
    expect(await revokedPreview.json()).toMatchObject({ valid: false, state: "revoked" });

    const expiring = await request("/api/workspace/invitations", mutation("POST", { role: "viewer", expiresInHours: 1 }, ownerCookie), env);
    const expiringBody = await expiring.json() as { invitation: { id: string }; inviteUrl: string };
    await env.DB.prepare("UPDATE workspace_invitations SET expires_at = 1 WHERE id = ?1").bind(expiringBody.invitation.id).run();
    const expiredPreview = await request("/api/invitations/preview", mutation("POST", { token: expiringBody.inviteUrl.split("#")[1] }), env);
    expect(await expiredPreview.json()).toMatchObject({ valid: false, state: "expired" });
    const raw = await env.DB.prepare("SELECT token_hash FROM workspace_invitations WHERE id = ?1").bind(expiringBody.invitation.id).first<{ token_hash: string }>();
    expect(raw?.token_hash).not.toBe(expiringBody.inviteUrl.split("#")[1]);
  });

  it("invalidates removed member sessions while protecting the owner", async () => {
    const members = await request("/api/workspace/members", { headers: { Cookie: ownerCookie } }, env);
    const editor = (await members.json() as { members: Array<{ userId: string; username: string }> }).members.find((member) => member.username === "editor")!;
    const removal = await request(`/api/workspace/members/${editor.userId}`, mutation("DELETE", undefined, ownerCookie), env);
    expect(removal.status).toBe(200);
    expect((await request("/api/pages", { headers: { Cookie: editorCookie } }, env)).status).toBe(401);
    const owner = (await request("/api/session", { headers: { Cookie: ownerCookie } }, env));
    const ownerId = ((await owner.json()) as { user: { id: string } }).user.id;
    expect((await request(`/api/workspace/members/${ownerId}`, mutation("DELETE", undefined, ownerCookie), env)).status).toBe(409);
  });

  it("persists workspace state and preserves owner publishing", async () => {
    const saved = await request("/api/workspace", mutation("PUT", { name: "Acme workspace", useCase: "work" }, ownerCookie), env);
    expect(await saved.json()).toEqual({ initialized: true, name: "Acme workspace", useCase: "work" });
    expect((await request(`/api/pages/${pageId}/publish`, mutation("POST", undefined, ownerCookie), env)).status).toBe(200);
    const publicPage = await request(`/p/${pageSlug}`, undefined, env);
    expect(publicPage.status).toBe(200);
    expect(await publicPage.text()).toContain("Private draft");
    expect((await request(`/api/pages/${pageId}/unpublish`, mutation("POST", undefined, ownerCookie), env)).status).toBe(200);
    expect((await request(`/p/${pageSlug}`, undefined, env)).status).toBe(404);
  });
});
