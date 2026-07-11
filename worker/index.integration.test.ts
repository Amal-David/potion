// @vitest-environment node

import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app, { type Env } from "./index";
import { encodePbkdf2Hash } from "./security";

const ORIGIN = "https://quillflare.test";
const PASSWORD = "correct horse battery staple";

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

describe("Quillflare Worker routes", () => {
  let miniflare: Miniflare;
  let env: Env;
  let cookie = "";
  let pageId = "";
  let pageSlug = "";

  beforeAll(async () => {
    miniflare = new Miniflare({
      modules: true,
      script: "export default { fetch() { return new Response('asset') } }",
      d1Databases: { DB: "quillflare-test" },
    });
    const database = await miniflare.getD1Database("DB");
    for (const migrationPath of ["migrations/0001_quillflare.sql", "migrations/0002_workspace_settings.sql"]) {
      const migration = await readFile(migrationPath, "utf8");
      for (const statement of migrationStatements(migration)) {
        await database.prepare(statement).run();
      }
    }
    env = {
      ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } as unknown as Fetcher,
      DB: database,
      OWNER_PASSWORD_HASH: await encodePbkdf2Hash(
        PASSWORD,
        new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]),
        10_000,
      ),
      SESSION_SECRET: "integration-test-session-secret-with-enough-entropy",
    };
  });

  afterAll(async () => {
    await miniflare.dispose();
  });

  it("rejects private data before authentication", async () => {
    const response = await app.request(`${ORIGIN}/api/pages`, undefined, env);
    expect(response.status).toBe(401);
  });

  it("logs in and persists a private page", async () => {
    const login = await app.request(
      `${ORIGIN}/api/session/login`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ password: PASSWORD }),
      },
      env,
    );
    expect(login.status).toBe(200);
    cookie = login.headers.get("Set-Cookie")?.split(";")[0] ?? "";
    expect(cookie).toContain("quillflare_session=");

    const created = await app.request(
      `${ORIGIN}/api/pages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          Origin: ORIGIN,
        },
        body: JSON.stringify({
          title: "Integration page",
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Private draft" }] }],
          },
        }),
      },
      env,
    );
    expect(created.status).toBe(201);
    const page = (await created.json()) as { id: string; slug: string };
    pageId = page.id;
    pageSlug = page.slug;

    const privatePublicRoute = await app.request(`${ORIGIN}/p/${pageSlug}`, undefined, env);
    expect(privatePublicRoute.status).toBe(404);
  });

  it("finds persisted page content through indexed search", async () => {
    const response = await app.request(
      `${ORIGIN}/api/search?q=Private`,
      { headers: { Cookie: cookie } },
      env,
    );
    expect(response.status).toBe(200);
    const results = (await response.json()) as Array<{ id: string }>;
    expect(results.map((result) => result.id)).toContain(pageId);
  });

  it("persists onboarding state for returning sessions", async () => {
    const fresh = await app.request(`${ORIGIN}/api/workspace`, { headers: { Cookie: cookie } }, env);
    expect(fresh.status).toBe(200);
    expect(await fresh.json()).toEqual({ initialized: false, name: "Quillflare", useCase: null });

    const invalid = await app.request(
      `${ORIGIN}/api/workspace`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie, Origin: ORIGIN },
        body: JSON.stringify({ name: "", useCase: "unknown" }),
      },
      env,
    );
    expect(invalid.status).toBe(400);

    const saved = await app.request(
      `${ORIGIN}/api/workspace`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie, Origin: ORIGIN },
        body: JSON.stringify({ name: "Acme workspace", useCase: "work" }),
      },
      env,
    );
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ initialized: true, name: "Acme workspace", useCase: "work" });

    const returning = await app.request(`${ORIGIN}/api/workspace`, { headers: { Cookie: cookie } }, env);
    expect(await returning.json()).toEqual({ initialized: true, name: "Acme workspace", useCase: "work" });
  });

  it("exposes only published content and hides it again after unpublish", async () => {
    const publish = await app.request(
      `${ORIGIN}/api/pages/${pageId}/publish`,
      { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN } },
      env,
    );
    expect(publish.status).toBe(200);

    const publicPage = await app.request(`${ORIGIN}/p/${pageSlug}`, undefined, env);
    expect(publicPage.status).toBe(200);
    expect(publicPage.headers.get("Cache-Control")).toBe("no-store");
    expect(await publicPage.text()).toContain("Private draft");

    const unpublish = await app.request(
      `${ORIGIN}/api/pages/${pageId}/unpublish`,
      { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN } },
      env,
    );
    expect(unpublish.status).toBe(200);

    const hiddenAgain = await app.request(`${ORIGIN}/p/${pageSlug}`, undefined, env);
    expect(hiddenAgain.status).toBe(404);
  });
});
