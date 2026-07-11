import type { BlockDocument, BlockNode, JsonObject } from "../shared/contracts";

export const MAX_DOCUMENT_BYTES = 900_000;
export const MAX_DOCUMENT_NODES = 1_500;
export const MAX_DOCUMENT_DEPTH = 32;
export const MAX_TEXT_LENGTH = 20_000;
export const MAX_PLAIN_TEXT_LENGTH = 120_000;

const NODE_TYPES = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "bulletList",
  "orderedList",
  "listItem",
  "taskList",
  "taskItem",
  "codeBlock",
  "horizontalRule",
  "hardBreak",
  "image",
  "text",
]);

const MARK_TYPES = new Set(["bold", "italic", "strike", "code", "link", "underline", "highlight"]);
const BLOCK_TYPES = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "bulletList",
  "orderedList",
  "listItem",
  "taskList",
  "taskItem",
  "codeBlock",
  "horizontalRule",
  "image",
]);

export class DocumentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentValidationError";
  }
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertSafeUrl(value: unknown, kind: "link" | "image"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2_048 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new DocumentValidationError(`${kind} URL is invalid`);
  }
  const trimmed = value.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  if (kind === "link" && trimmed.startsWith("#")) {
    return trimmed;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DocumentValidationError(`${kind} URL is invalid`);
  }
  const protocols = kind === "image" ? ["http:", "https:"] : ["http:", "https:", "mailto:", "tel:"];
  if (!protocols.includes(parsed.protocol)) {
    throw new DocumentValidationError(`${kind} URL protocol is not allowed`);
  }
  return trimmed;
}

function sanitizeJson(value: unknown, depth: number): unknown {
  if (depth > 4) {
    throw new DocumentValidationError("document attributes are too deeply nested");
  }
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    if (value.length > 4_096) {
      throw new DocumentValidationError("document attribute is too large");
    }
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new DocumentValidationError("document contains a non-finite number");
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 32) {
      throw new DocumentValidationError("document attribute array is too large");
    }
    return value.map((entry) => sanitizeJson(entry, depth + 1));
  }
  if (isRecord(value)) {
    const keys = Object.keys(value);
    if (keys.length > 32) {
      throw new DocumentValidationError("document attributes have too many keys");
    }
    const result: Record<string, unknown> = {};
    for (const key of keys) {
      if (key.length > 100) {
        throw new DocumentValidationError("document attribute key is too large");
      }
      result[key] = sanitizeJson(value[key], depth + 1);
    }
    return result;
  }
  throw new DocumentValidationError("document contains an unsupported JSON value");
}

function sanitizeAttrs(value: unknown): JsonObject | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw new DocumentValidationError("node attributes must be an object");
  }
  const result = sanitizeJson(value, 0);
  if (!isRecord(result) || JSON.stringify(result).length > 8_000) {
    throw new DocumentValidationError("node attributes are too large");
  }
  return result;
}

interface ValidationState {
  nodes: number;
}

function validateMarks(value: unknown): Array<{ type: string; attrs?: JsonObject }> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.length > 10) {
    throw new DocumentValidationError("node marks are invalid");
  }
  return value.map((markValue) => {
    if (!isRecord(markValue) || typeof markValue.type !== "string" || !MARK_TYPES.has(markValue.type)) {
      throw new DocumentValidationError("node mark is not supported");
    }
    const attrs = sanitizeAttrs(markValue.attrs);
    if (markValue.type === "link") {
      if (!attrs || typeof attrs.href !== "string") {
        throw new DocumentValidationError("link mark is missing href");
      }
      attrs.href = assertSafeUrl(attrs.href, "link");
    }
    return attrs ? { type: markValue.type, attrs } : { type: markValue.type };
  });
}

function validateNode(value: unknown, state: ValidationState, depth: number): BlockNode {
  if (!isRecord(value) || typeof value.type !== "string" || !NODE_TYPES.has(value.type)) {
    throw new DocumentValidationError("document contains an unsupported block");
  }
  state.nodes += 1;
  if (state.nodes > MAX_DOCUMENT_NODES || depth > MAX_DOCUMENT_DEPTH) {
    throw new DocumentValidationError("document is too large or deeply nested");
  }

  const type = value.type;
  const attrs = sanitizeAttrs(value.attrs);
  const node: BlockNode = { type };
  if (attrs) {
    node.attrs = attrs;
  }

  if (type === "text") {
    if (typeof value.text !== "string" || value.text.length > MAX_TEXT_LENGTH) {
      throw new DocumentValidationError("text block is invalid");
    }
    node.text = value.text;
    const marks = validateMarks(value.marks);
    if (marks) {
      node.marks = marks;
    }
    return node;
  }

  if (value.text !== undefined || value.marks !== undefined) {
    throw new DocumentValidationError("only text blocks may contain text or marks");
  }
  if (type === "heading") {
    const level = attrs?.level;
    if (level !== undefined && (typeof level !== "number" || !Number.isInteger(level) || level < 1 || level > 6)) {
      throw new DocumentValidationError("heading level is invalid");
    }
  }
  if (type === "image") {
    if (!attrs || typeof attrs.src !== "string") {
      throw new DocumentValidationError("image block is missing src");
    }
    attrs.src = assertSafeUrl(attrs.src, "image");
    if (attrs.alt !== undefined && typeof attrs.alt !== "string") {
      throw new DocumentValidationError("image alt text is invalid");
    }
    if (attrs.title !== undefined && typeof attrs.title !== "string") {
      throw new DocumentValidationError("image title is invalid");
    }
  }
  if (type === "taskItem" && attrs?.checked !== undefined && typeof attrs.checked !== "boolean") {
    throw new DocumentValidationError("task state is invalid");
  }

  if (value.content !== undefined) {
    if (!Array.isArray(value.content) || value.content.length > MAX_DOCUMENT_NODES) {
      throw new DocumentValidationError("block content is invalid");
    }
    node.content = value.content.map((child) => validateNode(child, state, depth + 1));
  } else if (BLOCK_TYPES.has(type) && !["image", "horizontalRule", "hardBreak"].includes(type)) {
    node.content = [];
  }
  return node;
}

export function validateDocument(value: unknown): BlockDocument {
  let rawSize: number;
  try {
    rawSize = JSON.stringify(value).length;
  } catch {
    throw new DocumentValidationError("document is not valid JSON");
  }
  if (rawSize > MAX_DOCUMENT_BYTES) {
    throw new DocumentValidationError("document is too large");
  }
  if (!isRecord(value) || value.type !== "doc" || !Array.isArray(value.content)) {
    throw new DocumentValidationError("document must be a doc with content");
  }
  const state: ValidationState = { nodes: 0 };
  const content = value.content.map((node) => validateNode(node, state, 1));
  const document: BlockDocument = { type: "doc", content };
  if (JSON.stringify(document).length > MAX_DOCUMENT_BYTES) {
    throw new DocumentValidationError("document is too large");
  }
  return document;
}

export function extractPlainText(document: BlockDocument): string {
  const chunks: string[] = [];
  const visit = (node: BlockNode): void => {
    if (node.type === "text" && node.text) {
      chunks.push(node.text);
    }
    if (node.type === "image" && typeof node.attrs?.alt === "string") {
      chunks.push(node.attrs.alt);
    }
    for (const child of node.content ?? []) {
      visit(child);
    }
    if (BLOCK_TYPES.has(node.type)) {
      chunks.push("\n");
    }
  };
  for (const node of document.content) {
    visit(node);
  }
  return chunks.join("").replace(/[ \t]+\n/g, "\n").trim().slice(0, MAX_PLAIN_TEXT_LENGTH);
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function attr(attrs: JsonObject | undefined, name: string): string | undefined {
  const value = attrs?.[name];
  return typeof value === "string" ? value : undefined;
}

function renderInline(nodes: BlockNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") {
        return "<br />";
      }
      if (node.type !== "text") {
        return renderNode(node);
      }
      let output = escapeHtml(node.text ?? "");
      for (const mark of node.marks ?? []) {
        switch (mark.type) {
          case "bold":
            output = `<strong>${output}</strong>`;
            break;
          case "italic":
            output = `<em>${output}</em>`;
            break;
          case "strike":
            output = `<s>${output}</s>`;
            break;
          case "underline":
            output = `<u>${output}</u>`;
            break;
          case "highlight":
            output = `<mark>${output}</mark>`;
            break;
          case "code":
            output = `<code>${output}</code>`;
            break;
          case "link": {
            const href = attr(mark.attrs, "href");
            if (href) {
              output = `<a href="${escapeHtml(href)}" rel="noopener noreferrer" target="_blank">${output}</a>`;
            }
            break;
          }
          default:
            break;
        }
      }
      return output;
    })
    .join("");
}

function renderNode(node: BlockNode): string {
  const content = node.content ?? [];
  switch (node.type) {
    case "paragraph":
      return `<p>${renderInline(content)}</p>`;
    case "heading": {
      const rawLevel = node.attrs?.level;
      const level = typeof rawLevel === "number" && Number.isInteger(rawLevel) && rawLevel >= 1 && rawLevel <= 6 ? rawLevel : 2;
      return `<h${level}>${renderInline(content)}</h${level}>`;
    }
    case "blockquote":
      return `<blockquote>${content.map(renderNode).join("")}</blockquote>`;
    case "bulletList":
      return `<ul>${content.map(renderNode).join("")}</ul>`;
    case "orderedList":
      return `<ol>${content.map(renderNode).join("")}</ol>`;
    case "listItem":
      return `<li>${content.map((child) => (child.type === "paragraph" ? renderInline(child.content ?? []) : renderNode(child))).join("")}</li>`;
    case "taskList":
      return `<ul class="task-list">${content.map(renderNode).join("")}</ul>`;
    case "taskItem": {
      const checked = node.attrs?.checked === true ? " checked" : "";
      return `<li><input type="checkbox" disabled${checked} />${content.map((child) => (child.type === "paragraph" ? renderInline(child.content ?? []) : renderNode(child))).join("")}</li>`;
    }
    case "codeBlock":
      return `<pre><code>${escapeHtml(content.map((child) => child.text ?? "").join(""))}</code></pre>`;
    case "horizontalRule":
      return "<hr />";
    case "hardBreak":
      return "<br />";
    case "image": {
      const src = attr(node.attrs, "src") ?? "";
      const alt = attr(node.attrs, "alt") ?? "";
      const title = attr(node.attrs, "title");
      const titleAttribute = title ? ` title="${escapeHtml(title)}"` : "";
      return `<figure><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${titleAttribute} loading="lazy" referrerpolicy="no-referrer" /></figure>`;
    }
    case "text":
      return renderInline([node]);
    default:
      return "";
  }
}

export function renderDocument(document: BlockDocument): string {
  return document.content.map(renderNode).join("");
}

export function validateSlug(value: string): string {
  const slug = value.trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 120) {
    throw new DocumentValidationError("slug must contain lowercase letters, numbers, and hyphens");
  }
  return slug;
}

export function slugify(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return slug || "page";
}
