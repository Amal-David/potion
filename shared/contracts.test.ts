import { describe, expect, it } from "vitest";
import { EMPTY_DOCUMENT } from "./contracts";

describe("shared document contract", () => {
  it("starts with an editable paragraph so a new page is never blank", () => {
    expect(EMPTY_DOCUMENT).toEqual({
      type: "doc",
      content: [{ type: "paragraph" }],
    });
  });
});
