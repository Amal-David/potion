import type {
  BlockDocument,
  PageDetail,
  PageSummary,
  SessionState,
  WorkspaceState,
  WorkspaceUseCase,
} from "../shared/contracts";
import { EMPTY_DOCUMENT } from "../shared/contracts";
import { normalizeDocument } from "./document";

type UnknownRecord = Record<string, unknown>;

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = "REQUEST_FAILED") {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstValue(record: UnknownRecord, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

function unwrap(value: unknown): unknown {
  if (!isRecord(value)) return value;
  for (const key of ["data", "result", "payload"]) {
    if (value[key] !== undefined) return value[key];
  }
  return value;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function normalizeSession(value: unknown): SessionState {
  const payload = unwrap(value);
  if (!isRecord(payload)) return { authenticated: false };
  const session = isRecord(payload.session) ? payload.session : payload;
  return {
    authenticated: asBoolean(
      firstValue(session, ["authenticated", "isAuthenticated", "loggedIn"]),
      false,
    ),
  };
}

export function normalizeWorkspace(value: unknown): WorkspaceState {
  const payload = unwrap(value);
  if (!isRecord(payload)) {
    return { initialized: false, name: "Quillflare", useCase: null };
  }
  const useCase = firstValue(payload, ["useCase", "use_case"]);
  return {
    initialized: asBoolean(payload.initialized, false),
    name: asString(payload.name, "Quillflare"),
    useCase: useCase === "personal" || useCase === "work" || useCase === "school" ? useCase : null,
  };
}

export function normalizePageSummary(value: unknown): PageSummary | null {
  if (!isRecord(value)) return null;
  const id = firstValue(value, ["id", "pageId"]);
  if (typeof id !== "string" || !id) return null;

  return {
    id,
    parentId: (firstValue(value, ["parentId", "parent_id"]) as string | null | undefined) ?? null,
    title: asString(firstValue(value, ["title", "name"]), "Untitled page"),
    slug: asString(firstValue(value, ["slug"]), id),
    icon: typeof firstValue(value, ["icon", "emoji"]) === "string" ? (firstValue(value, ["icon", "emoji"]) as string) : null,
    position: asNumber(firstValue(value, ["position", "sortOrder", "order"]), 0),
    isArchived: asBoolean(firstValue(value, ["isArchived", "archived"]), false),
    isPublished: asBoolean(firstValue(value, ["isPublished", "published"]), false),
    updatedAt: asString(firstValue(value, ["updatedAt", "updated_at"]), new Date(0).toISOString()),
  };
}

export function normalizePageDetail(value: unknown): PageDetail | null {
  const unwrapped = unwrap(value);
  const payload = isRecord(unwrapped) && isRecord(unwrapped.page) ? unwrapped.page : unwrapped;
  const summary = normalizePageSummary(payload);
  if (!summary || !isRecord(payload)) return null;

  return {
    ...summary,
    document: normalizeDocument(firstValue(payload, ["document", "content"]) ?? EMPTY_DOCUMENT),
    revision: asNumber(firstValue(payload, ["revision", "version"]), 0),
    publicUrl:
      typeof firstValue(payload, ["publicUrl", "public_url", "url"]) === "string"
        ? (firstValue(payload, ["publicUrl", "public_url", "url"]) as string)
        : null,
  };
}

export function normalizePageList(value: unknown): PageSummary[] {
  const payload = unwrap(value);
  const items = Array.isArray(payload)
    ? payload
    : isRecord(payload)
      ? (firstValue(payload, ["pages", "items", "results"]) as unknown[] | undefined) ?? []
      : [];
  return items.flatMap((item) => {
    const page = normalizePageSummary(item);
    return page ? [page] : [];
  });
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const body = await readBody(response);
  if (!response.ok) {
    const payload = unwrap(body);
    const error = isRecord(payload) && isRecord(payload.error) ? payload.error : payload;
    const message = isRecord(error) ? asString(error.message, response.statusText || "Request failed") : response.statusText || "Request failed";
    const code = isRecord(error) ? asString(error.code, "REQUEST_FAILED") : "REQUEST_FAILED";
    throw new ApiRequestError(message, response.status, code);
  }
  return body as T;
}

export const api = {
  async getSession(): Promise<SessionState> {
    return normalizeSession(await request<unknown>("/api/session"));
  },

  async login(password: string): Promise<SessionState> {
    return normalizeSession(await request<unknown>("/api/session/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }));
  },

  async logout(): Promise<void> {
    await request<unknown>("/api/session/logout", { method: "POST" });
  },

  async getWorkspace(): Promise<WorkspaceState> {
    return normalizeWorkspace(await request<unknown>("/api/workspace"));
  },

  async setupWorkspace(input: { name: string; useCase: WorkspaceUseCase }): Promise<WorkspaceState> {
    return normalizeWorkspace(await request<unknown>("/api/workspace", {
      method: "PUT",
      body: JSON.stringify(input),
    }));
  },

  async listPages(includeArchived = false): Promise<PageSummary[]> {
    const suffix = includeArchived ? "?includeArchived=true" : "";
    return normalizePageList(await request<unknown>(`/api/pages${suffix}`));
  },

  async searchPages(query: string): Promise<PageSummary[]> {
    const params = new URLSearchParams({ q: query });
    return normalizePageList(await request<unknown>(`/api/search?${params.toString()}`));
  },

  async getPage(pageId: string): Promise<PageDetail> {
    const page = normalizePageDetail(await request<unknown>(`/api/pages/${encodeURIComponent(pageId)}`));
    if (!page) throw new ApiRequestError("The page response was invalid.", 500, "INVALID_PAGE");
    return page;
  },

  async createPage(input: { title: string; parentId?: string | null; document?: BlockDocument }): Promise<PageDetail> {
    const page = normalizePageDetail(await request<unknown>("/api/pages", {
      method: "POST",
      body: JSON.stringify({ title: input.title, parentId: input.parentId ?? null, ...(input.document ? { document: input.document } : {}) }),
    }));
    if (!page) throw new ApiRequestError("The new page response was invalid.", 500, "INVALID_PAGE");
    return page;
  },

  async updatePage(pageId: string, input: { title: string; document: BlockDocument; revision: number }): Promise<PageDetail> {
    const page = normalizePageDetail(await request<unknown>(`/api/pages/${encodeURIComponent(pageId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: input.title,
        document: input.document,
      }),
    }));
    if (!page) throw new ApiRequestError("The saved page response was invalid.", 500, "INVALID_PAGE");
    return page;
  },

  async updatePageMetadata(pageId: string, input: { icon?: string | null; parentId?: string | null }): Promise<PageDetail> {
    const page = normalizePageDetail(await request<unknown>(`/api/pages/${encodeURIComponent(pageId)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }));
    if (!page) throw new ApiRequestError("The updated page response was invalid.", 500, "INVALID_PAGE");
    return page;
  },

  async archivePage(pageId: string): Promise<void> {
    await request<unknown>(`/api/pages/${encodeURIComponent(pageId)}/archive`, { method: "POST" });
  },

  async restorePage(pageId: string): Promise<PageDetail> {
    const page = normalizePageDetail(await request<unknown>(`/api/pages/${encodeURIComponent(pageId)}/unarchive`, { method: "POST" }));
    if (!page) throw new ApiRequestError("The restored page response was invalid.", 500, "INVALID_PAGE");
    return page;
  },

  async setPublished(pageId: string, published: boolean): Promise<PageDetail | null> {
    const action = published ? "publish" : "unpublish";
    const response = await request<unknown>(`/api/pages/${encodeURIComponent(pageId)}/${action}`, { method: "POST" });
    return normalizePageDetail(response);
  },

  async export(format: "json" | "markdown", pageId?: string): Promise<{ blob: Blob; filename: string }> {
    const extension = format === "markdown" ? "md" : "json";
    const path = pageId
      ? `/api/pages/${encodeURIComponent(pageId)}/export.${extension}`
      : `/api/export.${extension}`;
    const response = await fetch(path, { credentials: "same-origin" });
    if (!response.ok) {
      const body = await readBody(response);
      const message = isRecord(body) && isRecord(body.error)
        ? asString(body.error.message, "Export failed")
        : "Export failed";
      throw new ApiRequestError(message, response.status, "EXPORT_FAILED");
    }

    const disposition = response.headers.get("Content-Disposition") ?? "";
    const filenameMatch = disposition.match(/filename\*?=(?:UTF-8''|\")?([^;\"]+)/i);
    const fallback = pageId ? `quillflare-page.${extension}` : `quillflare-export.${extension}`;
    return {
      blob: await response.blob(),
      filename: filenameMatch?.[1] ? decodeURIComponent(filenameMatch[1]) : fallback,
    };
  },
};
