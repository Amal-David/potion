import type {
  AcceptInvitationResponse,
  BlockDocument,
  CollectionDetail,
  CollectionFilter,
  CollectionProperty,
  CollectionPropertyType,
  CollectionRow,
  CollectionRowsPage,
  CollectionSelectOption,
  CollectionSort,
  CollectionSummary,
  CollectionValue,
  CollectionView,
  CollectionViewConfig,
  CollectionViewType,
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

function asCollectionValue(value: unknown): CollectionValue | undefined {
  return value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) ? value : undefined;
}

function normalizeCollectionProperty(value: unknown): CollectionProperty | null {
  if (!isRecord(value) || typeof value.id !== "string") return null;
  const collectionId = firstValue(value, ["collectionId", "collection_id"]);
  const type = value.type;
  if (typeof collectionId !== "string" || (type !== "text" && type !== "number" && type !== "date" && type !== "select" && type !== "checkbox" && type !== "url")) return null;
  const options = Array.isArray(value.options) ? value.options.flatMap((option) => {
    if (!isRecord(option) || typeof option.id !== "string" || typeof option.name !== "string") return [];
    return [{ id: option.id, name: option.name }];
  }) : [];
  return { id: value.id, collectionId, name: asString(value.name, "Property"), type, options, position: asNumber(value.position, 0) };
}

function normalizeCollectionViewConfig(value: unknown): CollectionViewConfig {
  if (!isRecord(value)) return { visiblePropertyIds: [], groupPropertyId: null, filter: null, sort: null };
  const visiblePropertyIds = Array.isArray(value.visiblePropertyIds) ? value.visiblePropertyIds.filter((id): id is string => typeof id === "string") : [];
  const filterRecord = isRecord(value.filter) ? value.filter : null;
  const filterValue = filterRecord ? asCollectionValue(filterRecord.value) : undefined;
  const filter: CollectionFilter | null = filterRecord && typeof filterRecord.propertyId === "string" && (filterRecord.operator === "equals" || filterRecord.operator === "not_equals" || filterRecord.operator === "contains" || filterRecord.operator === "is_empty" || filterRecord.operator === "is_not_empty")
    ? { propertyId: filterRecord.propertyId, operator: filterRecord.operator, ...(filterValue === undefined ? {} : { value: filterValue }) }
    : null;
  const sortRecord = isRecord(value.sort) ? value.sort : null;
  const sort: CollectionSort | null = sortRecord && typeof sortRecord.propertyId === "string" && (sortRecord.direction === "asc" || sortRecord.direction === "desc")
    ? { propertyId: sortRecord.propertyId, direction: sortRecord.direction }
    : null;
  return {
    visiblePropertyIds,
    groupPropertyId: typeof value.groupPropertyId === "string" ? value.groupPropertyId : null,
    filter,
    sort,
  };
}

function normalizeCollectionView(value: unknown): CollectionView | null {
  if (!isRecord(value) || typeof value.id !== "string") return null;
  const collectionId = firstValue(value, ["collectionId", "collection_id"]);
  if (typeof collectionId !== "string" || (value.type !== "table" && value.type !== "list" && value.type !== "board")) return null;
  return { id: value.id, collectionId, name: asString(value.name, "View"), type: value.type, config: normalizeCollectionViewConfig(value.config), position: asNumber(value.position, 0) };
}

function normalizeCollectionSummary(value: unknown): CollectionSummary | null {
  if (!isRecord(value) || typeof value.id !== "string") return null;
  return {
    id: value.id,
    name: asString(value.name, "Untitled collection"),
    description: typeof value.description === "string" ? value.description : "",
    rowCount: asNumber(firstValue(value, ["rowCount", "row_count"]), 0),
    updatedAt: asString(firstValue(value, ["updatedAt", "updated_at"]), new Date(0).toISOString()),
  };
}

export function normalizeCollectionDetail(value: unknown): CollectionDetail | null {
  const payload = unwrap(value);
  const summary = normalizeCollectionSummary(payload);
  if (!summary || !isRecord(payload)) return null;
  return {
    ...summary,
    properties: Array.isArray(payload.properties) ? payload.properties.flatMap((property) => normalizeCollectionProperty(property) ?? []) : [],
    views: Array.isArray(payload.views) ? payload.views.flatMap((view) => normalizeCollectionView(view) ?? []) : [],
  };
}

export function normalizeCollectionList(value: unknown): CollectionSummary[] {
  const payload = unwrap(value);
  const entries = Array.isArray(payload) ? payload : isRecord(payload) && Array.isArray(payload.collections) ? payload.collections : [];
  return entries.flatMap((entry) => normalizeCollectionSummary(entry) ?? []);
}

function normalizeCollectionRow(value: unknown): CollectionRow | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.collectionId !== "string") return null;
  const page = normalizePageSummary(value.page);
  if (!page) return null;
  const values: Record<string, CollectionValue> = {};
  if (isRecord(value.values)) {
    for (const [propertyId, propertyValue] of Object.entries(value.values)) {
      const normalized = asCollectionValue(propertyValue);
      if (normalized !== undefined) values[propertyId] = normalized;
    }
  }
  return { id: value.id, collectionId: value.collectionId, page, position: asNumber(value.position, 0), values, updatedAt: asString(value.updatedAt, page.updatedAt) };
}

export function normalizeCollectionRowsPage(value: unknown): CollectionRowsPage {
  const payload = unwrap(value);
  if (!isRecord(payload)) return { rows: [], nextCursor: null };
  const rows = Array.isArray(payload.rows) ? payload.rows.flatMap((row) => normalizeCollectionRow(row) ?? []) : [];
  return { rows, nextCursor: typeof payload.nextCursor === "string" ? payload.nextCursor : null };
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

  async listCollections(): Promise<CollectionSummary[]> {
    return normalizeCollectionList(await request<unknown>("/api/collections"));
  },

  async getCollection(collectionId: string): Promise<CollectionDetail> {
    const collection = normalizeCollectionDetail(await request<unknown>(`/api/collections/${encodeURIComponent(collectionId)}`));
    if (!collection) throw new ApiRequestError("The collection response was invalid.", 500, "INVALID_COLLECTION");
    return collection;
  },

  async createCollection(input: { name: string; description?: string }): Promise<CollectionDetail> {
    const collection = normalizeCollectionDetail(await request<unknown>("/api/collections", { method: "POST", body: JSON.stringify(input) }));
    if (!collection) throw new ApiRequestError("The new collection response was invalid.", 500, "INVALID_COLLECTION");
    return collection;
  },

  async updateCollection(collectionId: string, input: { name?: string; description?: string }): Promise<CollectionDetail> {
    const collection = normalizeCollectionDetail(await request<unknown>(`/api/collections/${encodeURIComponent(collectionId)}`, { method: "PATCH", body: JSON.stringify(input) }));
    if (!collection) throw new ApiRequestError("The updated collection response was invalid.", 500, "INVALID_COLLECTION");
    return collection;
  },

  async createCollectionProperty(collectionId: string, input: { name: string; type: CollectionPropertyType; options?: CollectionSelectOption[] }): Promise<CollectionProperty> {
    const property = normalizeCollectionProperty(await request<unknown>(`/api/collections/${encodeURIComponent(collectionId)}/properties`, { method: "POST", body: JSON.stringify(input) }));
    if (!property) throw new ApiRequestError("The property response was invalid.", 500, "INVALID_COLLECTION_PROPERTY");
    return property;
  },

  async createCollectionView(collectionId: string, input: { name: string; type: CollectionViewType; config?: CollectionViewConfig }): Promise<CollectionView> {
    const view = normalizeCollectionView(await request<unknown>(`/api/collections/${encodeURIComponent(collectionId)}/views`, { method: "POST", body: JSON.stringify(input) }));
    if (!view) throw new ApiRequestError("The view response was invalid.", 500, "INVALID_COLLECTION_VIEW");
    return view;
  },

  async updateCollectionView(collectionId: string, viewId: string, input: { name?: string; type?: CollectionViewType; config?: CollectionViewConfig }): Promise<CollectionView> {
    const view = normalizeCollectionView(await request<unknown>(`/api/collections/${encodeURIComponent(collectionId)}/views/${encodeURIComponent(viewId)}`, { method: "PATCH", body: JSON.stringify(input) }));
    if (!view) throw new ApiRequestError("The updated view response was invalid.", 500, "INVALID_COLLECTION_VIEW");
    return view;
  },

  async listCollectionRows(collectionId: string, cursor?: string | null, limit = 50): Promise<CollectionRowsPage> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (cursor) params.set("cursor", cursor);
    return normalizeCollectionRowsPage(await request<unknown>(`/api/collections/${encodeURIComponent(collectionId)}/rows?${params.toString()}`));
  },

  async createCollectionRow(collectionId: string, input: { title: string; values?: Record<string, CollectionValue> }): Promise<CollectionRow> {
    const row = normalizeCollectionRow(await request<unknown>(`/api/collections/${encodeURIComponent(collectionId)}/rows`, { method: "POST", body: JSON.stringify(input) }));
    if (!row) throw new ApiRequestError("The row response was invalid.", 500, "INVALID_COLLECTION_ROW");
    return row;
  },

  async updateCollectionRow(collectionId: string, rowId: string, input: { title?: string; values?: Record<string, CollectionValue>; position?: number }): Promise<CollectionRow> {
    const row = normalizeCollectionRow(await request<unknown>(`/api/collections/${encodeURIComponent(collectionId)}/rows/${encodeURIComponent(rowId)}`, { method: "PATCH", body: JSON.stringify(input) }));
    if (!row) throw new ApiRequestError("The updated row response was invalid.", 500, "INVALID_COLLECTION_ROW");
    return row;
  },

  async deleteCollectionRow(collectionId: string, rowId: string): Promise<void> {
    await request<unknown>(`/api/collections/${encodeURIComponent(collectionId)}/rows/${encodeURIComponent(rowId)}`, { method: "DELETE" });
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
