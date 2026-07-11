import { describe, expect, it } from "vitest";
import type { BlockDocument } from "../shared/contracts";
import { clearDraft, draftStorageKey, readDraft, saveDraft, saveStateLabel } from "./state";

const document: BlockDocument = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Keep this draft" }] }],
};

describe("draft state helpers", () => {
  it("round-trips a failed save draft through storage", () => {
    const storage = window.localStorage;
    storage.clear();

    saveDraft("page-1", document, storage);

    expect(storage.getItem(draftStorageKey("page-1"))).toBeTruthy();
    expect(readDraft("page-1", storage)).toEqual(document);

    clearDraft("page-1", storage);
    expect(readDraft("page-1", storage)).toBeNull();
  });

  it("keeps save labels stable for the visible status indicator", () => {
    expect(saveStateLabel("saving")).toBe("Saving");
    expect(saveStateLabel("saved")).toBe("Saved");
    expect(saveStateLabel("offline")).toBe("Offline draft");
    expect(saveStateLabel("error")).toBe("Save failed");
  });
});
