import { describe, expect, it } from "vitest";
import { documentToText, normalizeDocument, serializeEditorJson } from "./document";

describe("document helpers", () => {
  it("normalizes supported editor JSON and keeps readable text", () => {
    const document = serializeEditorJson({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Release notes" }] },
        { type: "paragraph", content: [{ type: "text", text: "Ready to publish." }] },
      ],
    });

    expect(document.type).toBe("doc");
    expect(document.content).toHaveLength(2);
    expect(documentToText(document)).toBe("Release notes Ready to publish.");
  });

  it("falls back to one empty paragraph for an invalid payload", () => {
    expect(normalizeDocument({ nope: true })).toEqual({
      type: "doc",
      content: [{ type: "paragraph" }],
    });
  });
});
