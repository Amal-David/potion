import { describe, expect, it, vi } from "vitest";
import { api, normalizeCollectionDetail, normalizeCollectionList, normalizeCollectionRowsPage, normalizePageDetail, normalizePageList, normalizeSession, normalizeWorkspace } from "./api";

describe("API response normalization", () => {
  it("accepts contract payloads nested under data", () => {
    expect(normalizeSession({ data: { authenticated: true } })).toEqual({ authenticated: true, bootstrapRequired: false, user: null });
    expect(normalizeWorkspace({ data: { initialized: true, name: "Acme", use_case: "work" } })).toEqual({ initialized: true, name: "Acme", useCase: "work" });
    expect(normalizePageList({ data: { pages: [{ id: "page-1", title: "Notes" }] } })).toEqual([
      expect.objectContaining({ id: "page-1", title: "Notes", parentId: null, isArchived: false }),
    ]);
  });

  it("normalizes a page detail without losing the document", () => {
    const page = normalizePageDetail({
      result: {
        id: "page-1",
        title: "Notes",
        document: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] },
        revision: 3,
        isPublished: true,
        publicUrl: "https://example.com/notes",
      },
    });

    expect(page).toEqual(expect.objectContaining({ id: "page-1", revision: 3, isPublished: true }));
    expect(page?.document.content[0]).toEqual(expect.objectContaining({ type: "paragraph" }));
    expect(page?.publicUrl).toBe("https://example.com/notes");
  });

  it("normalizes collection details, saved views, and page-backed rows", () => {
    const detail = normalizeCollectionDetail({
      data: {
        id: "collection-1", name: "Roadmap", row_count: 2,
        properties: [{ id: "status", collection_id: "collection-1", name: "Status", type: "select", options: [{ id: "todo", name: "Todo" }] }],
        views: [{ id: "board", collection_id: "collection-1", name: "Board", type: "board", config: { visiblePropertyIds: ["status"], groupPropertyId: "status", filter: null, sort: null } }],
      },
    });
    const page = normalizeCollectionRowsPage({ rows: [{ id: "row-1", collectionId: "collection-1", page: { id: "page-1", title: "Ship" }, values: { status: "todo" } }], nextCursor: "1" });

    expect(detail).toMatchObject({ id: "collection-1", rowCount: 2, properties: [{ id: "status", type: "select" }], views: [{ type: "board", config: { groupPropertyId: "status" } }] });
    expect(page).toMatchObject({ rows: [{ id: "row-1", page: { id: "page-1" }, values: { status: "todo" } }], nextCursor: "1" });
    expect(normalizeCollectionList({ collections: [{ id: "collection-1", name: "Roadmap", rowCount: 2 }] })).toEqual([expect.objectContaining({ id: "collection-1", rowCount: 2 })]);
  });

  it("uses the authenticated backend export routes for page downloads", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => 'attachment; filename="notes.md"' },
      blob: async () => new Blob(["# Notes"], { type: "text/markdown" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await api.export("markdown", "page-1");

    expect(fetchMock).toHaveBeenCalledWith("/api/pages/page-1/export.md", { credentials: "same-origin" });
    expect(result.filename).toBe("notes.md");
  });

  it("uses the account and invitation route contracts", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ authenticated: true, bootstrapRequired: false, user: { id: "owner", username: "ada", displayName: "Ada", email: "ada@example.com", role: "owner", status: "active" } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ valid: true, workspaceName: "Field Notes", role: "editor", expiresAt: 1_800_000_000 })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ invitation: { id: "invite-1", role: "viewer", email: "grace@example.com", expiresAt: 1_800_000_000, createdAt: "2026-01-01T00:00:00.000Z" }, inviteUrl: "https://potion.test/invite#token", delivery: "not_requested" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const session = await api.login({ identifier: "ada@example.com", password: "secret" });
    const preview = await api.previewInvitation("token");
    const created = await api.createInvitation({ role: "viewer", expiresInHours: 24, email: "grace@example.com" });

    expect(session.user).toEqual(expect.objectContaining({ id: "owner", role: "owner" }));
    expect(preview).toEqual(expect.objectContaining({ status: "valid" }));
    expect(created).toEqual(expect.objectContaining({ inviteUrl: "https://potion.test/invite#token" }));
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/session/login", expect.objectContaining({ method: "POST", body: JSON.stringify({ identifier: "ada@example.com", password: "secret" }) }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/invitations/preview", expect.objectContaining({ method: "POST", body: JSON.stringify({ token: "token" }) }));
    expect(fetchMock).toHaveBeenNthCalledWith(3, "/api/workspace/invitations", expect.objectContaining({ method: "POST", body: JSON.stringify({ role: "viewer", expiresInHours: 24, email: "grace@example.com" }) }));
  });

  it("returns invitation email capability with normalized invitations", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      emailConfigured: true,
      invitations: [{ id: "invite-1", role: "viewer", email: "grace@example.com", expiresAt: 1_800_000_000, createdAt: "2026-01-01T00:00:00.000Z", acceptedAt: 1_700_000_000, delivery: "sent" }],
    })));
    vi.stubGlobal("fetch", fetchMock);

    const settings = await api.listInvitationSettings();

    expect(settings).toEqual(expect.objectContaining({ emailConfigured: true, invitations: [expect.objectContaining({ id: "invite-1", acceptedAt: 1_700_000_000, deliveryStatus: "sent" })] }));
    expect(fetchMock).toHaveBeenCalledWith("/api/workspace/invitations", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("sends the expected revision with document saves", async () => {
    const document = { type: "doc" as const, content: [{ type: "paragraph" }] };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "page-1", title: "Notes", document, revision: 4 })));
    vi.stubGlobal("fetch", fetchMock);

    await api.updatePage("page-1", { title: "Notes", document, revision: 3 });

    expect(fetchMock).toHaveBeenCalledWith("/api/pages/page-1", expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify({ title: "Notes", document, expectedRevision: 3 }),
    }));
  });
});
