import type { BlockDocument, BlockNode, JsonObject } from "../shared/contracts";
import { EMPTY_DOCUMENT } from "../shared/contracts";

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneDocument(document: BlockDocument): BlockDocument {
  return JSON.parse(JSON.stringify(document)) as BlockDocument;
}

export function normalizeBlockNode(value: unknown): BlockNode | null {
  if (!isRecord(value) || typeof value.type !== "string") {
    return null;
  }

  const node: BlockNode = { type: value.type };

  if (isRecord(value.attrs)) {
    node.attrs = value.attrs;
  }

  if (typeof value.text === "string") {
    node.text = value.text;
  }

  if (Array.isArray(value.marks)) {
    node.marks = value.marks.flatMap((mark) => {
      if (!isRecord(mark) || typeof mark.type !== "string") {
        return [];
      }
      return [{ type: mark.type, ...(isRecord(mark.attrs) ? { attrs: mark.attrs } : {}) }];
    });
  }

  if (Array.isArray(value.content)) {
    node.content = value.content.flatMap((child) => {
      const normalized = normalizeBlockNode(child);
      return normalized ? [normalized] : [];
    });
  }

  return node;
}

export function normalizeDocument(value: unknown): BlockDocument {
  if (isRecord(value) && value.type === "doc" && Array.isArray(value.content)) {
    const content = value.content.flatMap((child) => {
      const normalized = normalizeBlockNode(child);
      return normalized ? [normalized] : [];
    });
    return { type: "doc", content: content.length > 0 ? content : cloneDocument(EMPTY_DOCUMENT).content };
  }

  if (isRecord(value) && Array.isArray(value.content)) {
    return normalizeDocument({ type: "doc", content: value.content });
  }

  return cloneDocument(EMPTY_DOCUMENT);
}

export function documentToText(document: BlockDocument): string {
  const visit = (node: BlockNode): string => {
    const ownText = typeof node.text === "string" ? node.text : "";
    const childText = node.content?.map(visit).join(" ") ?? "";
    return [ownText, childText].filter(Boolean).join(" ");
  };

  return document.content.map(visit).join("\n").replace(/\s+/g, " ").trim();
}

export function serializeEditorJson(value: unknown): BlockDocument {
  return normalizeDocument(value);
}
