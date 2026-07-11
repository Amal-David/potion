import { describe, expect, it, vi } from "vitest";
import { api, normalizePageDetail, normalizePageList, normalizeSession, normalizeWorkspace } from "./api";

describe("API response normalization", () => {
  it("accepts contract payloads nested under data", () => {
    expect(normalizeSession({ data: { authenticated: true } })).toEqual({ authenticated: true });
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
});
