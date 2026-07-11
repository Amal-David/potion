import type { BlockDocument } from "../shared/contracts";
import { normalizeDocument } from "./document";

export type SaveState = "idle" | "saving" | "saved" | "offline" | "error";

export function draftStorageKey(pageId: string): string {
  return `quillflare:draft:${pageId}`;
}

export function saveDraft(pageId: string, document: BlockDocument, storage?: Storage): void {
  const target = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!target) return;
  try {
    target.setItem(draftStorageKey(pageId), JSON.stringify(document));
  } catch {
    // The server save still gets a chance when browser storage is unavailable.
  }
}

export function readDraft(pageId: string, storage?: Storage): BlockDocument | null {
  const target = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!target) return null;

  try {
    const raw = target.getItem(draftStorageKey(pageId));
    return raw ? normalizeDocument(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function clearDraft(pageId: string, storage?: Storage): void {
  const target = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!target) return;
  try {
    target.removeItem(draftStorageKey(pageId));
  } catch {
    // A stale draft is harmless if storage is temporarily unavailable.
  }
}

export function isOfflineError(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof Error && error.name === "AbortError");
}

export function saveStateLabel(state: SaveState): string {
  switch (state) {
    case "saving":
      return "Saving";
    case "saved":
      return "Saved";
    case "offline":
      return "Offline draft";
    case "error":
      return "Save failed";
    default:
      return "Ready";
  }
}
