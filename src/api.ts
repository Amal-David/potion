import type {
  AcceptInvitationResponse,
  BlockDocument,
  CurrentUser,
  InvitationPreview,
  InvitationDelivery,
  PageDetail,
  PageSummary,
  SessionState,
  WorkspaceInvitation,
  WorkspaceMember,
  WorkspaceRole,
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
    bootstrapRequired: asBoolean(session.bootstrapRequired, false),
    user: normalizeCurrentUser(session.user),
  };
}

function normalizeRole(value: unknown): WorkspaceRole | null {
  return value === "owner" || value === "editor" || value === "viewer" ? value : null;
}

export function normalizeCurrentUser(value: unknown): CurrentUser | null {
  if (!isRecord(value)) return null;
  const id = firstValue(value, ["id", "userId"]);
  const role = normalizeRole(value.role);
  if (typeof id !== "string" || !id || !role) return null;
  return {
    id,
    username: asString(value.username, ""),
    displayName: asString(value.displayName, asString(value.username, "")),
    email: typeof value.email === "string" ? value.email : null,
    role,
    status: value.status === "disabled" ? "disabled" : "active",
  };
}

function normalizeUnixTime(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? Math.floor(parsed / 1_000) : null;
  }
  return null;
}

function normalizeMember(value: unknown): WorkspaceMember | null {
  if (!isRecord(value)) return null;
  const id = firstValue(value, ["id", "userId"]);
  const role = normalizeRole(value.role);
  if (typeof id !== "string" || !id || !role) return null;
  return {
    id,
    userId: typeof value.userId === "string" ? value.userId : id,
    username: asString(value.username, ""),
    displayName: asString(value.displayName, asString(value.username, "")),
    email: typeof value.email === "string" ? value.email : null,
    role,
    createdAt: asString(value.createdAt, ""),
  };
}

function normalizeInvitation(value: unknown): WorkspaceInvitation | null {
  if (!isRecord(value) || typeof value.id !== "string" || (value.role !== "editor" && value.role !== "viewer")) return null;
  return {
    id: value.id,
    workspaceId: asNumber(value.workspaceId, 1),
    role: value.role,
    deliveryEmail: typeof firstValue(value, ["deliveryEmail", "email"]) === "string" ? firstValue(value, ["deliveryEmail", "email"]) as string : null,
    deliveryStatus: (value.delivery === "not_requested" || value.delivery === "not_configured" || value.delivery === "pending" || value.delivery === "sent" || value.delivery === "failed" ? value.delivery : "not_requested") as InvitationDelivery,
    deliveryError: typeof value.deliveryError === "string" ? value.deliveryError : null,
    expiresAt: normalizeUnixTime(value.expiresAt) ?? 0,
    createdByUserId: asString(value.createdByUserId, ""),
    createdAt: asString(value.createdAt, ""),
    acceptedAt: normalizeUnixTime(value.acceptedAt),
    revokedAt: normalizeUnixTime(value.revokedAt),
  };
}

export type InvitationLookup =
  | { status: "valid"; invitation: InvitationPreview }
  | { status: "expired" | "revoked" | "used" };

export type CreatedInvitation = { invitation: WorkspaceInvitation; inviteUrl: string; delivery: InvitationDelivery };
export type InvitationSettings = { invitations: WorkspaceInvitation[]; emailConfigured: boolean };

export function normalizeWorkspace(value: unknown): WorkspaceState {
  const payload = unwrap(value);
  if (!isRecord(payload)) {
    return { initialized: false, name: "Potion", useCase: null };
  }
  const useCase = firstValue(payload, ["useCase", "use_case"]);
  return {
    initialized: asBoolean(payload.initialized, false),
    name: asString(payload.name, "Potion"),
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

  async bootstrapOwner(input: { legacyPassphrase: string; username: string; displayName: string; email?: string; password: string }): Promise<SessionState> {
    return normalizeSession(await request<unknown>("/api/bootstrap", {
      method: "POST",
      body: JSON.stringify({
        bootstrapPassword: input.legacyPassphrase,
        username: input.username,
        displayName: input.displayName,
        email: input.email,
        password: input.password,
      }),
    }));
  },

  async login(input: { identifier: string; password: string }): Promise<SessionState> {
    return normalizeSession(await request<unknown>("/api/session/login", {
      method: "POST",
      body: JSON.stringify(input),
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

  async previewInvitation(token: string): Promise<InvitationLookup> {
    const payload = unwrap(await request<unknown>("/api/invitations/preview", {
      method: "POST",
      body: JSON.stringify({ token }),
    }));
    if (!isRecord(payload)) throw new ApiRequestError("The invitation response was invalid.", 500, "INVALID_INVITATION");
    if (payload.valid === true && (payload.role === "editor" || payload.role === "viewer")) {
      const expiresAt = normalizeUnixTime(payload.expiresAt);
      if (expiresAt === null) throw new ApiRequestError("The invitation expiry was invalid.", 500, "INVALID_INVITATION");
      return { status: "valid", invitation: { valid: true, workspaceName: asString(payload.workspaceName, "Potion"), role: payload.role, expiresAt } };
    }
    return { status: payload.state === "revoked" ? "revoked" : payload.state === "accepted" || payload.state === "used" ? "used" : "expired" };
  },

  async acceptInvitation(input: { token: string; username: string; displayName: string; email?: string; password: string }): Promise<AcceptInvitationResponse> {
    const payload = unwrap(await request<unknown>("/api/invitations/accept", { method: "POST", body: JSON.stringify(input) }));
    if (!isRecord(payload)) throw new ApiRequestError("The invitation response was invalid.", 500, "INVALID_INVITATION");
    const membership = normalizeMember(payload.membership);
    if (!membership) throw new ApiRequestError("The invitation membership was invalid.", 500, "INVALID_INVITATION");
    return { session: normalizeSession(payload.session), membership };
  },

  async listMembers(): Promise<WorkspaceMember[]> {
    const payload = unwrap(await request<unknown>("/api/workspace/members"));
    const members = isRecord(payload) && Array.isArray(payload.members) ? payload.members : [];
    return members.flatMap((member) => {
      const normalized = normalizeMember(member);
      return normalized ? [normalized] : [];
    });
  },

  async changeMemberRole(userId: string, role: Exclude<WorkspaceRole, "owner">): Promise<void> {
    await request<unknown>(`/api/workspace/members/${encodeURIComponent(userId)}`, { method: "PATCH", body: JSON.stringify({ role }) });
  },

  async removeMember(userId: string): Promise<void> {
    await request<unknown>(`/api/workspace/members/${encodeURIComponent(userId)}`, { method: "DELETE" });
  },

  async listInvitationSettings(): Promise<InvitationSettings> {
    const payload = unwrap(await request<unknown>("/api/workspace/invitations"));
    const invitations = isRecord(payload) && Array.isArray(payload.invitations) ? payload.invitations : [];
    return {
      invitations: invitations.flatMap((invitation) => {
        const normalized = normalizeInvitation(invitation);
        return normalized ? [normalized] : [];
      }),
      emailConfigured: isRecord(payload) && payload.emailConfigured === true,
    };
  },

  async createInvitation(input: { role: Exclude<WorkspaceRole, "owner">; expiresInHours: number; email?: string; sendEmail?: boolean }): Promise<CreatedInvitation> {
    const payload = unwrap(await request<unknown>("/api/workspace/invitations", { method: "POST", body: JSON.stringify(input) }));
    if (!isRecord(payload)) throw new ApiRequestError("The invitation response was invalid.", 500, "INVALID_INVITATION");
    const invitation = normalizeInvitation(payload.invitation);
    if (!invitation || typeof payload.inviteUrl !== "string") throw new ApiRequestError("The invitation response was invalid.", 500, "INVALID_INVITATION");
    const delivery = payload.delivery === "not_configured" || payload.delivery === "pending" || payload.delivery === "sent" || payload.delivery === "failed" ? payload.delivery : "not_requested";
    return { invitation, inviteUrl: payload.inviteUrl, delivery };
  },

  async revokeInvitation(invitationId: string): Promise<void> {
    await request<unknown>(`/api/workspace/invitations/${encodeURIComponent(invitationId)}`, { method: "DELETE" });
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
        expectedRevision: input.revision,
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
    const fallback = pageId ? `potion-page.${extension}` : `potion-export.${extension}`;
    return {
      blob: await response.blob(),
      filename: filenameMatch?.[1] ? decodeURIComponent(filenameMatch[1]) : fallback,
    };
  },
};
