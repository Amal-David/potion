import { describe, expect, it } from "vitest";
import { DocumentValidationError, extractPlainText, renderDocument, validateDocument } from "./documents";

describe("worker document safety", () => {
  it("validates blocks and escapes public text and attributes", () => {
    const document = validateDocument({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "<script>alert('x')</script>" }],
        },
        {
          type: "image",
          attrs: { src: "https://example.com/image.png?caption=\"x\"", alt: "<image>" },
        },
      ],
    });

    const html = renderDocument(document);
    expect(html).toContain("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;");
    expect(html).toContain("src=\"https://example.com/image.png?caption=&quot;x&quot;\"");
    expect(html).toContain("alt=\"&lt;image&gt;\"");
    expect(extractPlainText(document)).toContain("<script>alert('x')</script>");
  });

  it("rejects unsupported nodes and unsafe protocols", () => {
    expect(() => validateDocument({ type: "doc", content: [{ type: "html", attrs: { html: "<b>x</b>" } }] })).toThrow(DocumentValidationError);
    expect(() => validateDocument({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }] }],
    })).toThrow(/protocol/);
  });
});
