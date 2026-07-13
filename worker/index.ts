import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";
import type { BlockDocument, PageDetail, PageSummary, SessionState, WorkspaceState, WorkspaceUseCase } from "../shared/contracts";
import { EMPTY_DOCUMENT } from "../shared/contracts";
import {
  DocumentValidationError,
  MAX_DOCUMENT_BYTES,
  extractPlainText,
  escapeHtml,
  renderDocument,
  slugify,
  validateDocument,
  validateSlug,
} from "./documents";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  readCookie,
  serializeSessionCookie,
  hashAccountPassword,
  validateAccountPassword,
} from "./security";
import {
  activeUserMembership,
  authenticateAccount,
  bootstrapOwnerAccount,
  checkAuthThrottle,
  clearAuthFailures,
  createUserSession,
  deleteUserSession,
  hashAuthThrottleKey,
  loadUserSession,
  ownerExists,
  recordAuthFailure,
  verifyLegacyBootstrapPassword,
  type AuthenticatedUser,
} from "./auth";
import {
  CollaborationError,
  acceptInvitation,
  changeMemberRole,
  createInvitation,
  listInvitations,
  listMembers,
  previewInvitation,
  removeMember,
  revokeInvitation,
  type CollaborationDatabase,
  type InvitationRole,
} from "./collaboration";
import { deliverInvitationEmail, isInvitationEmailConfigured } from "./invitation-email";

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  BOOTSTRAP_PASSWORD_HASH?: string;
  OWNER_PASSWORD_HASH?: string;
  OWNER_PASSWORD?: string;
  SESSION_SECRET: string;
  EMAIL_PROVIDER?: string;
  EMAIL_API_URL?: string;
  EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
}

interface Variables {
  sessionToken: string;
  user: AuthenticatedUser;
}

interface AppEnv {
  Bindings: Env;
  Variables: Variables;
}

type AppContext = Context<AppEnv>;

interface PageRow {
  id: string;
  parent_id: string | null;
  title: string;
  slug: string;
  icon: string | null;
  position: number;
  is_archived: number;
  is_published: number;
  current_revision: number;
  created_at: string;
  updated_at: string;
}

interface DocumentRow {
  page_id: string;
  document_json: string;
  plain_text: string;
  revision: number;
  updated_at: string;
}

interface PublishRow {
  page_id: string;
  public_slug: string;
  is_published: number;
  source_revision: number;
}

interface SearchRow extends PageRow {
  rank?: number;
}

interface WorkspaceRow {
  name: string;
  use_case: WorkspaceUseCase;
  initialized: number;
}

const app = new Hono<AppEnv>();
const MAX_JSON_BODY_BYTES = 1_000_000;
const MAX_TITLE_LENGTH = 240;
const MAX_SLUG_LENGTH = 120;
const MAX_QUERY_LENGTH = 120;
const MAX_ICON_LENGTH = 64;
const MAX_SEARCH_RESULTS = 50;
const MAX_REVISIONS = 50;
function jsonError(context: AppContext, status: number, code: string, message: string) {
  return context.json({ error: { code, message } }, status as never);
}

function nowIso(): string {
  return new Date().toISOString();
}

function isMutation(method: string): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

const sameOriginMutationProtection: MiddlewareHandler<AppEnv> = async (context, next) => {
  if (!isMutation(context.req.method)) {
    await next();
    return;
  }
  const requestUrl = new URL(context.req.url);
  const origin = context.req.header("Origin");
  if (origin && origin !== requestUrl.origin) {
    return jsonError(context, 403, "cross_origin", "Mutation origin is not allowed");
  }
  const fetchSite = context.req.header("Sec-Fetch-Site");
  if (fetchSite && !["same-origin", "same-site", "none"].includes(fetchSite)) {
    return jsonError(context, 403, "cross_origin", "Mutation origin is not allowed");
  }
  const referer = context.req.header("Referer");
  if (referer) {
    try {
      if (new URL(referer).origin !== requestUrl.origin) {
        return jsonError(context, 403, "cross_origin", "Mutation origin is not allowed");
      }
    } catch {
      return jsonError(context, 403, "cross_origin", "Mutation origin is not allowed");
    }
  }
  if (!origin && !referer && !fetchSite) {
    return jsonError(context, 403, "cross_origin", "Mutation origin is not allowed");
  }
  await next();
};

async function readJsonBody(context: AppContext, allowEmpty = false): Promise<unknown> {
  const contentLength = context.req.header("Content-Length");
  if (contentLength && Number(contentLength) > MAX_JSON_BODY_BYTES) {
    throw new DocumentValidationError("request body is too large");
  }
  const bytes = await context.req.raw.arrayBuffer();
  if (bytes.byteLength > MAX_JSON_BODY_BYTES) {
    throw new DocumentValidationError("request body is too large");
  }
  if (bytes.byteLength === 0 && allowEmpty) {
    return undefined;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new DocumentValidationError("request body must be valid JSON");
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new DocumentValidationError("request body must be an object");
  }
  return value as Record<string, unknown>;
}

function pathParam(context: AppContext, name: string): string {
  const value = context.req.param(name);
  if (!value) {
    throw new DocumentValidationError(`missing path parameter: ${name}`);
  }
  return value;
}

function readTitle(value: unknown, required = true): string | undefined {
  if (value === undefined && !required) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new DocumentValidationError("title must be a string");
  }
  const title = value.trim();
  if (!title || title.length > MAX_TITLE_LENGTH) {
    throw new DocumentValidationError("title is empty or too long");
  }
  return title;
}

function readSlug(value: unknown, required = false): string | undefined {
  if (value === undefined && !required) {
    return undefined;
  }
  if (typeof value !== "string" || value.length > MAX_SLUG_LENGTH) {
    throw new DocumentValidationError("slug is invalid");
  }
  return validateSlug(value);
}

function readParentId(value: unknown, required = false): string | null | undefined {
  if (value === undefined && !required) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (typeof value !== "string" || value.length < 1 || value.length > 100) {
    throw new DocumentValidationError("parentId is invalid");
  }
  return value;
}

function readIcon(value: unknown, required = false): string | null | undefined {
  if (value === undefined && !required) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (typeof value !== "string" || value.length > MAX_ICON_LENGTH) {
    throw new DocumentValidationError("icon is invalid");
  }
  return value;
}

function readPosition(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < -1_000_000_000 || value > 1_000_000_000) {
    throw new DocumentValidationError("position is invalid");
  }
  return value;
}

function readDocument(value: unknown): BlockDocument {
  return validateDocument(value);
}

function summarize(row: PageRow): PageSummary {
  return {
    id: row.id,
    parentId: row.parent_id,
    title: row.title,
    slug: row.slug,
    icon: row.icon,
    position: row.position,
    isArchived: row.is_archived === 1,
    isPublished: row.is_published === 1,
    updatedAt: row.updated_at,
  };
}

async function loadPage(db: D1Database, id: string): Promise<PageRow | null> {
  return db.prepare("SELECT id, parent_id, title, slug, icon, position, is_archived, is_published, current_revision, created_at, updated_at FROM pages WHERE id = ?1").bind(id).first<PageRow>();
}

async function loadDocument(db: D1Database, id: string): Promise<{ document: BlockDocument; revision: number }> {
  const row = await db.prepare("SELECT document_json, revision FROM page_documents WHERE page_id = ?1").bind(id).first<Pick<DocumentRow, "document_json" | "revision">>();
  if (!row) {
    return { document: EMPTY_DOCUMENT, revision: 0 };
  }
  try {
    return { document: readDocument(JSON.parse(row.document_json) as unknown), revision: row.revision };
  } catch {
    throw new Error("stored document is invalid");
  }
}

async function pageDetail(db: D1Database, row: PageRow): Promise<PageDetail> {
  const { document, revision } = await loadDocument(db, row.id);
  return {
    ...summarize(row),
    document,
    revision,
    publicUrl: row.is_published === 1 && row.is_archived === 0 ? `/p/${row.slug}` : null,
  };
}

async function assertParentAllowed(db: D1Database, pageId: string | null, parentId: string | null): Promise<void> {
  if (!parentId) {
    return;
  }
  if (parentId === pageId) {
    throw new DocumentValidationError("a page cannot contain itself");
  }
  const parent = await loadPage(db, parentId);
  if (!parent || parent.is_archived === 1) {
    throw new DocumentValidationError("parent page does not exist");
  }
  if (!pageId) {
    return;
  }
  const descendant = await db.prepare(
    "WITH RECURSIVE descendants(id) AS (SELECT ?1 UNION ALL SELECT pages.id FROM pages JOIN descendants ON pages.parent_id = descendants.id) SELECT id FROM descendants WHERE id = ?2 LIMIT 1",
  ).bind(pageId, parentId).first<{ id: string }>();
  if (descendant) {
    throw new DocumentValidationError("a page cannot be moved into its descendant");
  }
}

async function uniqueSlug(db: D1Database, requested: string): Promise<string> {
  const base = validateSlug(requested).slice(0, MAX_SLUG_LENGTH);
  let candidate = base;
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const row = await db.prepare("SELECT id FROM pages WHERE slug = ?1").bind(candidate).first<{ id: string }>();
    if (!row) {
      return candidate;
    }
    const suffixText = `-${suffix}`;
    candidate = `${base.slice(0, MAX_SLUG_LENGTH - suffixText.length)}${suffixText}`;
  }
  throw new Error("could not allocate a unique slug");
}

function isConstraintError(error: unknown): boolean {
  return error instanceof Error && /constraint|unique/i.test(error.message);
}

function clientKey(context: AppContext): string {
  return context.req.header("CF-Connecting-IP") ?? context.req.header("X-Forwarded-For")?.split(",")[0]?.trim() ?? "unknown";
}

function readUsername(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{3,64}$/.test(value)) {
    throw new DocumentValidationError("username must be 3-64 letters, numbers, underscores, or hyphens");
  }
  return value;
}

function readDisplayName(value: unknown, username: string): string {
  if (value === undefined) return username;
  if (typeof value !== "string") throw new DocumentValidationError("displayName must be a string");
  const displayName = value.trim();
  if (!displayName || displayName.length > 120) throw new DocumentValidationError("displayName is empty or too long");
  return displayName;
}

function readEmail(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.trim().length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
    throw new DocumentValidationError("email is invalid");
  }
  return value.trim().toLowerCase();
}

function readPassword(value: unknown): string {
  if (typeof value !== "string") throw new DocumentValidationError("password must be a string");
  const validation = validateAccountPassword(value);
  if (!validation.valid) throw new DocumentValidationError(validation.message ?? "password is invalid");
  return value;
}

async function userSessionFromRequest(env: Env, context: AppContext) {
  return loadUserSession(env.DB, readCookie(context.req.header("Cookie")), env.SESSION_SECRET);
}

const requireAuth: MiddlewareHandler = async (context, next) => {
  try {
    const session = await userSessionFromRequest(context.env, context);
    if (!session) {
      return jsonError(context, 401, "unauthenticated", "Authentication is required");
    }
    context.set("sessionToken", session.token);
    context.set("user", session);
    await next();
  } catch {
    return jsonError(context, 500, "session_unavailable", "Session verification is unavailable");
  }
};

function requireRole(...roles: AuthenticatedUser["role"][]): MiddlewareHandler<AppEnv> {
  return async (context, next) => {
    if (!roles.includes(context.get("user").role)) {
      return jsonError(context, 403, "forbidden", "You do not have permission for this action");
    }
    await next();
  };
}

async function sessionStatus(context: AppContext) {
  try {
    const session = await userSessionFromRequest(context.env, context);
    const bootstrapRequired = !(await ownerExists(context.env.DB));
    return context.json({
      authenticated: Boolean(session),
      bootstrapRequired,
      user: session ? { id: session.id, username: session.username, displayName: session.displayName, email: session.email, role: session.role, status: "active" } : null,
    } satisfies SessionState);
  } catch {
    return context.json({ authenticated: false, bootstrapRequired: false, user: null } satisfies SessionState);
  }
}

function sessionResponse(context: AppContext, session: { signedToken: string }) {
  context.header("Set-Cookie", serializeSessionCookie(session.signedToken, context.req.url, SESSION_TTL_SECONDS));
}

async function bootstrap(context: AppContext) {
  try {
    const payload = asRecord(await readJsonBody(context));
    allowedKeys(payload, ["bootstrapPassword", "passphrase", "username", "displayName", "email", "password"]);
    if (await ownerExists(context.env.DB)) return jsonError(context, 409, "bootstrap_complete", "An owner account already exists");
    const throttleKey = await hashAuthThrottleKey(`${clientKey(context)}:bootstrap`);
    const throttle = await checkAuthThrottle(context.env.DB, throttleKey);
    if (!throttle.allowed) return jsonError(context, 429, "too_many_attempts", "Too many bootstrap attempts");
    const bootstrapPassword = payload.bootstrapPassword ?? payload.passphrase;
    if (typeof bootstrapPassword !== "string" || !(await verifyLegacyBootstrapPassword(context.env, context.req.raw, bootstrapPassword))) {
      await recordAuthFailure(context.env.DB, throttleKey);
      return jsonError(context, 401, "invalid_credentials", "Invalid bootstrap credentials");
    }
    const username = readUsername(payload.username);
    const displayName = readDisplayName(payload.displayName, username);
    const email = readEmail(payload.email);
    const passwordHash = await hashAccountPassword(readPassword(payload.password));
    await ensureWorkspaceSettings(context.env.DB);
    const userId = crypto.randomUUID();
    const session = await bootstrapOwnerAccount(context.env.DB, {
      userId, membershipId: crypto.randomUUID(), username, displayName, email, passwordHash, sessionSecret: context.env.SESSION_SECRET,
    });
    await clearAuthFailures(context.env.DB, throttleKey);
    sessionResponse(context, session);
    return context.json({ authenticated: true, bootstrapRequired: false, user: { id: userId, username, displayName, email: email ?? null, role: "owner", status: "active" } } satisfies SessionState);
  } catch (error) {
    if (error instanceof DocumentValidationError) {
      return jsonError(context, 400, "invalid_request", error.message);
    }
    if (isConstraintError(error)) return jsonError(context, 409, "bootstrap_complete", "An owner account already exists");
    return jsonError(context, 500, "auth_not_configured", "Authentication is not configured");
  }
}

async function login(context: AppContext) {
  try {
    const payload = asRecord(await readJsonBody(context));
    allowedKeys(payload, ["identifier", "username", "email", "password", "passphrase"]);
    const identifier = payload.identifier ?? payload.username ?? payload.email;
    const password = payload.password ?? payload.passphrase;
    if (typeof identifier !== "string" || typeof password !== "string" || password.length === 0 || password.length > 512) {
      return jsonError(context, 401, "invalid_credentials", "Invalid credentials");
    }
    if (!(await ownerExists(context.env.DB))) {
      return jsonError(context, 409, "bootstrap_required", "Create the owner account before signing in");
    }
    const throttleKey = await hashAuthThrottleKey(`${clientKey(context)}:${identifier.trim().toLowerCase()}`);
    const throttle = await checkAuthThrottle(context.env.DB, throttleKey);
    if (!throttle.allowed) return jsonError(context, 429, "too_many_attempts", "Too many login attempts");
    const account = await authenticateAccount(context.env.DB, identifier, password);
    if (!account) {
      await recordAuthFailure(context.env.DB, throttleKey);
      return jsonError(context, 401, "invalid_credentials", "Invalid credentials");
    }
    const membership = await activeUserMembership(context.env.DB, account.id);
    if (!membership) {
      await recordAuthFailure(context.env.DB, throttleKey);
      return jsonError(context, 401, "invalid_credentials", "Invalid credentials");
    }
    const session = await createUserSession(context.env.DB, account.id, context.env.SESSION_SECRET);
    sessionResponse(context, session);
    await clearAuthFailures(context.env.DB, throttleKey);
    return context.json({ authenticated: true, bootstrapRequired: false, user: { id: membership.id, username: membership.username, displayName: membership.displayName, email: membership.email, role: membership.role, status: "active" } } satisfies SessionState);
  } catch (error) {
    if (error instanceof DocumentValidationError) return jsonError(context, 400, "invalid_request", error.message);
    return jsonError(context, 500, "auth_unavailable", "Authentication is unavailable");
  }
}

async function logout(context: AppContext) {
  try {
    const session = await userSessionFromRequest(context.env, context);
    if (session) await deleteUserSession(context.env.DB, session.token);
  } catch {
    // Clearing the browser cookie still makes logout effective for this client.
  }
  context.header("Set-Cookie", serializeSessionCookie("", context.req.url, 0));
  return context.json({ authenticated: false } satisfies SessionState);
}

async function workspaceState(context: AppContext) {
  try {
    const row = await context.env.DB.prepare(
      "SELECT name, use_case, initialized FROM workspace_settings WHERE id = 1",
    ).first<WorkspaceRow>();
    return context.json({
      initialized: row?.initialized === 1,
      name: row?.name ?? "Potion",
      useCase: row?.use_case ?? null,
    } satisfies WorkspaceState);
  } catch {
    return jsonError(context, 500, "persistence_error", "Workspace settings could not be loaded");
  }
}

async function ensureWorkspaceSettings(db: D1Database): Promise<void> {
  const timestamp = nowIso();
  await db.prepare(
    "INSERT INTO workspace_settings(id, name, use_case, initialized, created_at, updated_at) VALUES (1, 'Potion', 'personal', 0, ?1, ?1) ON CONFLICT(id) DO NOTHING",
  ).bind(timestamp).run();
}

async function updateWorkspace(context: AppContext) {
  try {
    const payload = asRecord(await readJsonBody(context));
    allowedKeys(payload, ["name", "useCase"]);
    if (typeof payload.name !== "string") {
      throw new DocumentValidationError("workspace name must be a string");
    }
    const name = payload.name.trim();
    if (!name || name.length > 80) {
      throw new DocumentValidationError("workspace name is empty or too long");
    }
    if (!(["personal", "work", "school"] as const).includes(payload.useCase as WorkspaceUseCase)) {
      throw new DocumentValidationError("workspace use case is invalid");
    }
    const useCase = payload.useCase as WorkspaceUseCase;
    const timestamp = nowIso();
    await context.env.DB.prepare(
      "INSERT INTO workspace_settings(id, name, use_case, initialized, created_at, updated_at) VALUES (1, ?1, ?2, 1, ?3, ?3) ON CONFLICT(id) DO UPDATE SET name = excluded.name, use_case = excluded.use_case, initialized = 1, updated_at = excluded.updated_at",
    ).bind(name, useCase, timestamp).run();
    return context.json({ initialized: true, name, useCase } satisfies WorkspaceState);
  } catch (error) {
    if (error instanceof DocumentValidationError) {
      return jsonError(context, 400, "invalid_request", error.message);
    }
    return jsonError(context, 500, "persistence_error", "Workspace settings could not be saved");
  }
}

function collaborationError(context: AppContext, error: unknown) {
  if (!(error instanceof CollaborationError)) return null;
  if (error.code === "forbidden") return jsonError(context, 403, "forbidden", "You do not have permission for this action");
  if (error.code === "owner_protected") return jsonError(context, 409, "owner_protected", "The owner membership cannot be changed or removed");
  if (error.code === "not_found") return jsonError(context, 404, "not_found", "The requested collaboration resource was not found");
  return jsonError(context, 400, "invalid_request", "The collaboration request is invalid");
}

function collaborationDb(context: AppContext): CollaborationDatabase {
  return context.env.DB as unknown as CollaborationDatabase;
}

function invitationPayload(invitation: Awaited<ReturnType<typeof createInvitation>> | Awaited<ReturnType<typeof previewInvitation>>) {
  if (!invitation) return null;
  return {
    id: invitation.id,
    role: invitation.role,
    email: invitation.email,
    expiresAt: invitation.expiresAt,
    createdAt: invitation.createdAt,
    acceptedAt: invitation.acceptedAt,
    revokedAt: invitation.revokedAt,
    state: invitation.state,
  };
}

async function previewInvite(context: AppContext) {
  try {
    const payload = asRecord(await readJsonBody(context));
    allowedKeys(payload, ["token"]);
    if (typeof payload.token !== "string" || !payload.token) throw new DocumentValidationError("token is required");
    const invitation = await previewInvitation(collaborationDb(context), payload.token);
    if (!invitation || invitation.state !== "valid") return context.json({ valid: false, state: invitation?.state ?? "expired" });
    const workspace = await context.env.DB.prepare("SELECT name FROM workspace_settings WHERE id = 1").first<{ name: string }>();
    return context.json({ valid: true, workspaceName: workspace?.name ?? "Potion", role: invitation.role, expiresAt: invitation.expiresAt });
  } catch (error) {
    if (error instanceof DocumentValidationError) return jsonError(context, 400, "invalid_request", error.message);
    return jsonError(context, 500, "invitation_unavailable", "Invitation preview is unavailable");
  }
}

async function acceptInvite(context: AppContext) {
  try {
    const payload = asRecord(await readJsonBody(context));
    allowedKeys(payload, ["token", "username", "displayName", "email", "password"]);
    if (typeof payload.token !== "string" || !payload.token) throw new DocumentValidationError("token is required");
    const username = readUsername(payload.username);
    const displayName = readDisplayName(payload.displayName, username);
    const email = readEmail(payload.email);
    const preview = await previewInvitation(collaborationDb(context), payload.token);
    if (!preview || preview.state !== "valid") {
      return jsonError(context, 410, preview?.state ?? "expired", "This invitation cannot be accepted");
    }
    const userId = crypto.randomUUID();
    const result = await acceptInvitation(collaborationDb(context), {
      token: payload.token,
      userId,
      membershipId: crypto.randomUUID(),
      username,
      displayName,
      email,
      passwordHash: await hashAccountPassword(readPassword(payload.password)),
    });
    if (result.outcome !== "accepted") {
      const status = result.outcome === "username_taken" || result.outcome === "email_taken" ? 409 : 410;
      return jsonError(context, status, result.outcome, "This invitation cannot be accepted");
    }
    const membership = await context.env.DB.prepare(
      "SELECT user_id, role, created_at FROM workspace_memberships WHERE user_id = ?1",
    ).bind(userId).first<{ user_id: string; role: AuthenticatedUser["role"]; created_at: string }>();
    const account = await context.env.DB.prepare("SELECT id, username, display_name, email FROM users WHERE id = ?1").bind(userId).first<{ id: string; username: string; display_name: string; email: string | null }>();
    if (!account) throw new Error("accepted invitation account is missing");
    const session = await createUserSession(context.env.DB, account.id, context.env.SESSION_SECRET);
    sessionResponse(context, session);
    const current = await activeUserMembership(context.env.DB, account.id);
    return context.json({
      session: { authenticated: true, bootstrapRequired: false, user: current ? { ...current, status: "active" } : null },
      membership: { id: account.id, userId: account.id, username: account.username, displayName: account.display_name, email: account.email, role: current?.role, createdAt: membership?.created_at ?? "" },
    }, 201);
  } catch (error) {
    if (error instanceof DocumentValidationError || error instanceof CollaborationError) return jsonError(context, 400, "invalid_request", error.message);
    if (isConstraintError(error)) return jsonError(context, 409, "conflict", "Invitation acceptance conflicted with an existing account");
    return jsonError(context, 500, "invitation_unavailable", "Invitation acceptance is unavailable");
  }
}

async function workspaceInvitations(context: AppContext) {
  try {
    const actorId = context.get("user").id;
    if (context.req.method === "GET") {
      const invitations = await listInvitations(collaborationDb(context), actorId);
      const delivery = await context.env.DB.prepare("SELECT id, delivery_status, delivery_error FROM workspace_invitations WHERE workspace_id = 1").all<{ id: string; delivery_status: string; delivery_error: string | null }>();
      const byId = new Map(delivery.results.map((row) => [row.id, row]));
      return context.json({
        invitations: invitations.map((invitation) => ({ ...invitationPayload(invitation), delivery: byId.get(invitation.id)?.delivery_status ?? "not_requested", deliveryError: byId.get(invitation.id)?.delivery_error ?? null })),
        emailConfigured: isInvitationEmailConfigured(context.env),
      });
    }
    const payload = asRecord(await readJsonBody(context));
    allowedKeys(payload, ["role", "expiresInHours", "expiry", "email", "sendEmail"]);
    if (payload.role !== "editor" && payload.role !== "viewer") throw new DocumentValidationError("role must be editor or viewer");
    if (payload.expiresInHours !== undefined && payload.expiry !== undefined) throw new DocumentValidationError("provide expiry or expiresInHours, not both");
    let expiresInSeconds: number | undefined;
    if (payload.expiresInHours !== undefined) {
      if (typeof payload.expiresInHours !== "number" || !Number.isFinite(payload.expiresInHours)) throw new DocumentValidationError("expiresInHours is invalid");
      expiresInSeconds = Math.round(payload.expiresInHours * 60 * 60);
    } else if (payload.expiry !== undefined) {
      const expiry = typeof payload.expiry === "number" ? payload.expiry * 1_000 : typeof payload.expiry === "string" ? Date.parse(payload.expiry) : Number.NaN;
      if (!Number.isFinite(expiry)) throw new DocumentValidationError("expiry is invalid");
      expiresInSeconds = Math.floor(expiry / 1_000) - Math.floor(Date.now() / 1_000);
    }
    const email = readEmail(payload.email);
    if (payload.sendEmail !== undefined && typeof payload.sendEmail !== "boolean") throw new DocumentValidationError("sendEmail must be a boolean");
    const invitation = await createInvitation(collaborationDb(context), actorId, { role: payload.role as InvitationRole, email, expiresInSeconds });
    const inviteUrl = `${new URL("/invite", context.req.url).toString()}#${invitation.token}`;
    const workspace = await context.env.DB.prepare("SELECT name FROM workspace_settings WHERE id = 1").first<{ name: string }>();
    const delivery = payload.sendEmail === true ? await deliverInvitationEmail(context.env, { to: email, inviteUrl, workspaceName: workspace?.name ?? "Potion", role: invitation.role, expiresAt: invitation.expiresAt }) : "not_requested";
    if (delivery !== "not_requested") {
      await context.env.DB.prepare("UPDATE workspace_invitations SET delivery_status = ?1, delivery_error = ?2, delivery_sent_at = ?3, updated_at = ?4 WHERE id = ?5")
        .bind(delivery, delivery === "failed" ? "delivery_failed" : null, delivery === "sent" ? Math.floor(Date.now() / 1_000) : null, nowIso(), invitation.id).run();
    }
    return context.json({ invitation: invitationPayload(invitation), inviteUrl, delivery }, 201);
  } catch (error) {
    const handled = collaborationError(context, error);
    if (handled) return handled;
    if (error instanceof DocumentValidationError) return jsonError(context, 400, "invalid_request", error.message);
    return jsonError(context, 500, "invitation_unavailable", "Invitation could not be created");
  }
}

async function revokeWorkspaceInvitation(context: AppContext) {
  try {
    return context.json({ invitation: invitationPayload(await revokeInvitation(collaborationDb(context), context.get("user").id, pathParam(context, "id"))) });
  } catch (error) {
    return collaborationError(context, error) ?? jsonError(context, 500, "invitation_unavailable", "Invitation could not be revoked");
  }
}

async function workspaceMembers(context: AppContext) {
  try {
    const actorId = context.get("user").id;
    if (context.req.method === "GET") {
      const members = await listMembers(collaborationDb(context), actorId);
      const profiles = await context.env.DB.prepare("SELECT id, display_name FROM users").all<{ id: string; display_name: string }>();
      const displayNames = new Map(profiles.results.map((profile) => [profile.id, profile.display_name]));
      return context.json({ members: members.map((member) => ({ id: member.user_id, userId: member.user_id, username: member.username, displayName: displayNames.get(member.user_id) ?? member.username, email: member.email, role: member.role, createdAt: member.created_at })) });
    }
    const targetUserId = pathParam(context, "userId");
    if (context.req.method === "PATCH") {
      const payload = asRecord(await readJsonBody(context));
      allowedKeys(payload, ["role"]);
      if (payload.role !== "editor" && payload.role !== "viewer") throw new DocumentValidationError("role must be editor or viewer");
      await changeMemberRole(collaborationDb(context), actorId, targetUserId, payload.role);
      return context.json({ ok: true });
    }
    await removeMember(collaborationDb(context), actorId, targetUserId);
    return context.json({ ok: true });
  } catch (error) {
    const handled = collaborationError(context, error);
    if (handled) return handled;
    if (error instanceof DocumentValidationError) return jsonError(context, 400, "invalid_request", error.message);
    return jsonError(context, 500, "membership_unavailable", "Membership could not be updated");
  }
}

async function listPages(context: AppContext) {
  const includeArchived = context.req.query("includeArchived") === "true";
  const parentId = context.req.query("parentId");
  const params: Array<string | number | null> = [];
  let where = includeArchived ? "1 = 1" : "p.is_archived = 0";
  if (parentId !== undefined) {
    where += parentId === "" || parentId === "root" ? " AND p.parent_id IS NULL" : " AND p.parent_id = ?";
    if (parentId !== "" && parentId !== "root") {
      params.push(parentId);
    }
  }
  const result = await context.env.DB.prepare(
    `SELECT p.id, p.parent_id, p.title, p.slug, p.icon, p.position, p.is_archived, p.is_published, p.current_revision, p.created_at, p.updated_at FROM pages p WHERE ${where} ORDER BY p.parent_id IS NOT NULL, p.position ASC, p.updated_at DESC LIMIT 500`,
  ).bind(...params).all<PageRow>();
  return context.json(result.results.map(summarize));
}

function toTree(pages: PageSummary[]): Array<PageSummary & { children: Array<PageSummary & { children: PageSummary[] }> }> {
  const nodes = new Map<string, PageSummary & { children: PageSummary[] }>();
  for (const page of pages) {
    nodes.set(page.id, { ...page, children: [] });
  }
  const roots: Array<PageSummary & { children: PageSummary[] }> = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots as Array<PageSummary & { children: Array<PageSummary & { children: PageSummary[] }> }>;
}

async function pageTree(context: AppContext) {
  const includeArchived = context.req.query("includeArchived") === "true";
  const where = includeArchived ? "1 = 1" : "p.is_archived = 0";
  const result = await context.env.DB.prepare(
    `SELECT p.id, p.parent_id, p.title, p.slug, p.icon, p.position, p.is_archived, p.is_published, p.current_revision, p.created_at, p.updated_at FROM pages p WHERE ${where} ORDER BY p.position ASC, p.updated_at DESC LIMIT 500`,
  ).all<PageRow>();
  const pages = result.results.map(summarize);
  return context.json({ pages, tree: toTree(pages) });
}

function allowedKeys(payload: Record<string, unknown>, keys: string[]): void {
  const allowed = new Set(keys);
  const unexpected = Object.keys(payload).find((key) => !allowed.has(key));
  if (unexpected) {
    throw new DocumentValidationError(`unsupported field: ${unexpected}`);
  }
}

async function createPage(context: AppContext) {
  try {
    const payload = asRecord(await readJsonBody(context));
    allowedKeys(payload, ["title", "slug", "parentId", "icon", "position", "document"]);
    const title = readTitle(payload.title ?? "Untitled page") ?? "Untitled page";
    const parentId = readParentId(payload.parentId);
    await assertParentAllowed(context.env.DB, null, parentId ?? null);
    const icon = readIcon(payload.icon) ?? null;
    const position = readPosition(payload.position) ?? 0;
    const document = payload.document === undefined ? EMPTY_DOCUMENT : readDocument(payload.document);
    const slug = await uniqueSlug(context.env.DB, readSlug(payload.slug) ?? slugify(title));
    const id = crypto.randomUUID();
    const timestamp = nowIso();
    const documentJson = JSON.stringify(document);
    const plainText = extractPlainText(document);
    await context.env.DB.batch([
      context.env.DB.prepare("INSERT INTO pages(id, parent_id, title, slug, icon, position, is_archived, is_published, current_revision, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, 0, 0, ?7, ?7)").bind(id, parentId ?? null, title, slug, icon, position, timestamp),
      context.env.DB.prepare("INSERT INTO page_documents(page_id, document_json, plain_text, revision, updated_at) VALUES (?1, ?2, ?3, 0, ?4)").bind(id, documentJson, plainText, timestamp),
    ]);
    const row = await loadPage(context.env.DB, id);
    if (!row) {
      throw new Error("page was not created");
    }
    return context.json(await pageDetail(context.env.DB, row), 201);
  } catch (error) {
    if (error instanceof DocumentValidationError) {
      return jsonError(context, 400, "invalid_request", error.message);
    }
    if (isConstraintError(error)) {
      return jsonError(context, 409, "conflict", "Page could not be created with those values");
    }
    return jsonError(context, 500, "persistence_error", "Page could not be created");
  }
}

async function readPage(context: AppContext) {
  try {
    const row = await loadPage(context.env.DB, pathParam(context, "id"));
    return row ? context.json(await pageDetail(context.env.DB, row)) : jsonError(context, 404, "not_found", "Page not found");
  } catch {
    return jsonError(context, 500, "persistence_error", "Page could not be loaded");
  }
}

interface PageChanges {
  title?: string;
  slug?: string;
  parentId?: string | null;
  icon?: string | null;
  position?: number;
  isArchived?: boolean;
  document?: BlockDocument;
  expectedRevision?: number;
}

function parsePageChanges(payload: Record<string, unknown>, documentOnly = false): PageChanges {
  if (documentOnly && payload.type === "doc") {
    return { document: readDocument(payload) };
  }
  allowedKeys(payload, documentOnly ? ["document", "expectedRevision"] : ["title", "slug", "parentId", "icon", "position", "isArchived", "document", "content", "expectedRevision"]);
  const changes: PageChanges = {};
  if (payload.title !== undefined) changes.title = readTitle(payload.title, true)!;
  if (payload.slug !== undefined) changes.slug = readSlug(payload.slug, true)!;
  if (payload.parentId !== undefined) changes.parentId = readParentId(payload.parentId, true) ?? null;
  if (payload.icon !== undefined) changes.icon = readIcon(payload.icon, true) ?? null;
  if (payload.position !== undefined) changes.position = readPosition(payload.position);
  if (payload.isArchived !== undefined) {
    if (typeof payload.isArchived !== "boolean") throw new DocumentValidationError("isArchived is invalid");
    changes.isArchived = payload.isArchived;
  }
  const documentValue = payload.document ?? payload.content;
  if (documentValue !== undefined) changes.document = readDocument(documentValue);
  if (payload.expectedRevision !== undefined) {
    if (!Number.isSafeInteger(payload.expectedRevision) || (payload.expectedRevision as number) < 0) throw new DocumentValidationError("expectedRevision is invalid");
    changes.expectedRevision = payload.expectedRevision as number;
  }
  if (Object.keys(changes).length === 0) throw new DocumentValidationError("no changes supplied");
  return changes;
}

async function updatePage(context: AppContext, documentOnly = false) {
  const id = pathParam(context, "id");
  try {
    const current = await loadPage(context.env.DB, id);
    if (!current) return jsonError(context, 404, "not_found", "Page not found");
    const body = await readJsonBody(context);
    const payload = documentOnly && isDocumentBody(body) ? { document: body } : asRecord(body);
    const changes = parsePageChanges(payload, documentOnly);
    if (changes.expectedRevision !== undefined && changes.expectedRevision !== current.current_revision) {
      return jsonError(context, 409, "stale_revision", "The page has changed; refresh before saving");
    }
    const title = changes.title ?? current.title;
    const slug = changes.slug && changes.slug !== current.slug ? await uniqueSlug(context.env.DB, changes.slug) : current.slug;
    const parentId = changes.parentId === undefined ? current.parent_id : changes.parentId;
    await assertParentAllowed(context.env.DB, id, parentId);
    const icon = changes.icon === undefined ? current.icon : changes.icon;
    const position = changes.position === undefined ? current.position : changes.position;
    const isArchived = changes.isArchived === undefined ? current.is_archived === 1 : changes.isArchived;
    const timestamp = nowIso();
    const statements: D1PreparedStatement[] = [];
    statements.push(
      context.env.DB.prepare("UPDATE pages SET parent_id = ?1, title = ?2, slug = ?3, icon = ?4, position = ?5, is_archived = ?6, is_published = CASE WHEN ?6 = 1 THEN 0 ELSE is_published END, updated_at = ?7 WHERE id = ?8").bind(parentId, title, slug, icon, position, isArchived ? 1 : 0, timestamp, id),
    );
    if (isArchived) {
      statements.push(context.env.DB.prepare("UPDATE publishes SET is_published = 0, updated_at = ?1 WHERE page_id = ?2").bind(timestamp, id));
    }
    if (changes.document) {
      const nextRevision = current.current_revision + 1;
      const documentJson = JSON.stringify(changes.document);
      const plainText = extractPlainText(changes.document);
      statements.push(
        context.env.DB.prepare("UPDATE pages SET current_revision = ?1, updated_at = ?2 WHERE id = ?3").bind(nextRevision, timestamp, id),
        context.env.DB.prepare("INSERT INTO page_documents(page_id, document_json, plain_text, revision, updated_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(page_id) DO UPDATE SET document_json = excluded.document_json, plain_text = excluded.plain_text, revision = excluded.revision, updated_at = excluded.updated_at").bind(id, documentJson, plainText, nextRevision, timestamp),
        context.env.DB.prepare("INSERT INTO revisions(id, page_id, revision, document_json, plain_text, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(`${id}:${nextRevision}`, id, nextRevision, documentJson, plainText, timestamp),
        context.env.DB.prepare("DELETE FROM revisions WHERE page_id = ?1 AND revision NOT IN (SELECT revision FROM revisions WHERE page_id = ?1 ORDER BY revision DESC LIMIT ?2)").bind(id, MAX_REVISIONS),
      );
    }
    await context.env.DB.batch(statements);
    const updated = await loadPage(context.env.DB, id);
    if (!updated) return jsonError(context, 404, "not_found", "Page not found");
    return context.json(await pageDetail(context.env.DB, updated));
  } catch (error) {
    if (error instanceof DocumentValidationError) return jsonError(context, 400, "invalid_request", error.message);
    if (isConstraintError(error)) return jsonError(context, 409, "conflict", "Page could not be updated with those values");
    return jsonError(context, 500, "persistence_error", "Page could not be updated");
  }
}

function isDocumentBody(value: unknown): value is BlockDocument {
  return typeof value === "object" && value !== null && !Array.isArray(value) && (value as { type?: unknown }).type === "doc";
}

async function archivePage(context: AppContext, archived: boolean) {
  const id = pathParam(context, "id");
  try {
    const row = await loadPage(context.env.DB, id);
    if (!row) return jsonError(context, 404, "not_found", "Page not found");
    const timestamp = nowIso();
    await context.env.DB.batch([
      context.env.DB.prepare("UPDATE pages SET is_archived = ?1, is_published = CASE WHEN ?1 = 1 THEN 0 ELSE is_published END, updated_at = ?2 WHERE id = ?3").bind(archived ? 1 : 0, timestamp, id),
      ...(archived ? [context.env.DB.prepare("UPDATE publishes SET is_published = 0, updated_at = ?1 WHERE page_id = ?2").bind(timestamp, id)] : []),
    ]);
    const updated = await loadPage(context.env.DB, id);
    return updated ? context.json(await pageDetail(context.env.DB, updated)) : jsonError(context, 404, "not_found", "Page not found");
  } catch {
    return jsonError(context, 500, "persistence_error", "Page archive state could not be changed");
  }
}

function searchExpression(query: string): string {
  return query
    .trim()
    .split(/\s+/)
    .map((token) => token.replace(/[^a-zA-Z0-9_-]/g, ""))
    .filter(Boolean)
    .map((token) => `"${token}"*`)
    .join(" AND ");
}

async function searchPages(context: AppContext) {
  const query = context.req.query("q")?.trim() ?? "";
  if (!query || query.length > MAX_QUERY_LENGTH) return jsonError(context, 400, "invalid_query", "Search query is empty or too long");
  const expression = searchExpression(query);
  if (!expression) return jsonError(context, 400, "invalid_query", "Search query is empty or too broad");
  const result = await context.env.DB.prepare(
    "SELECT p.id, p.parent_id, p.title, p.slug, p.icon, p.position, p.is_archived, p.is_published, p.current_revision, p.created_at, p.updated_at, bm25(page_search) AS rank FROM page_search JOIN pages p ON p.id = page_search.page_id WHERE page_search MATCH ?1 AND p.is_archived = 0 ORDER BY rank ASC, p.updated_at DESC LIMIT ?2",
  ).bind(expression, MAX_SEARCH_RESULTS).all<SearchRow>();
  return context.json(result.results.map(summarize));
}

async function publishPage(context: AppContext, published: boolean) {
  const id = pathParam(context, "id");
  try {
    const row = await loadPage(context.env.DB, id);
    if (!row) return jsonError(context, 404, "not_found", "Page not found");
    if (published && row.is_archived === 1) return jsonError(context, 409, "archived", "Archived pages cannot be published");
    let publicSlug = row.slug;
    if (published && context.req.method !== "DELETE") {
      const rawBody = await readJsonBody(context, true);
      if (rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)) {
        const payload = rawBody as Record<string, unknown>;
        allowedKeys(payload, ["slug", "publicSlug"]);
        const requested = payload.publicSlug ?? payload.slug;
        if (requested !== undefined) publicSlug = await uniqueSlug(context.env.DB, readSlug(requested, true)!);
      }
    }
    const { revision } = await loadDocument(context.env.DB, id);
    const timestamp = nowIso();
    await context.env.DB.batch(
      published
        ? [
            context.env.DB.prepare("UPDATE pages SET slug = ?1, is_published = 1, updated_at = ?2 WHERE id = ?3").bind(publicSlug, timestamp, id),
            context.env.DB.prepare("INSERT INTO publishes(page_id, public_slug, is_published, source_revision, published_at, updated_at) VALUES (?1, ?2, 1, ?3, ?4, ?4) ON CONFLICT(page_id) DO UPDATE SET public_slug = excluded.public_slug, is_published = 1, source_revision = excluded.source_revision, published_at = excluded.published_at, updated_at = excluded.updated_at").bind(id, publicSlug, revision, timestamp),
          ]
        : [
            context.env.DB.prepare("UPDATE pages SET is_published = 0, updated_at = ?1 WHERE id = ?2").bind(timestamp, id),
            context.env.DB.prepare("UPDATE publishes SET is_published = 0, updated_at = ?1 WHERE page_id = ?2").bind(timestamp, id),
          ],
    );
    const updated = await loadPage(context.env.DB, id);
    return updated ? context.json(await pageDetail(context.env.DB, updated)) : jsonError(context, 404, "not_found", "Page not found");
  } catch (error) {
    if (error instanceof DocumentValidationError) return jsonError(context, 400, "invalid_request", error.message);
    if (isConstraintError(error)) return jsonError(context, 409, "conflict", "That public slug is already in use");
    return jsonError(context, 500, "persistence_error", "Page publish state could not be changed");
  }
}

interface PublicPageRow {
  title: string;
  document_json: string;
  public_slug: string;
}

async function publicPage(context: AppContext) {
  const slug = pathParam(context, "slug");
  const row = await context.env.DB.prepare(
    "SELECT p.title, d.document_json, pub.public_slug FROM publishes pub JOIN pages p ON p.id = pub.page_id JOIN page_documents d ON d.page_id = p.id WHERE pub.public_slug = ?1 AND pub.is_published = 1 AND p.is_published = 1 AND p.is_archived = 0 LIMIT 1",
  ).bind(slug).first<PublicPageRow>();
  if (!row) return context.notFound();
  try {
    const document = readDocument(JSON.parse(row.document_json) as unknown);
    const title = escapeHtml(row.title);
    const content = renderDocument(document);
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><meta name="description" content="${escapeHtml(extractPlainText(document).slice(0, 160))}"><style>body{margin:0;background:#f4f6f7;color:#24282b;font:16px/1.65 system-ui,sans-serif}main{max-width:760px;margin:0 auto;padding:64px 24px 96px;background:#fff;min-height:100vh;box-sizing:border-box}h1{font:600 2.4rem/1.1 Georgia,serif;margin:0 0 40px}p{margin:0 0 1.2em}pre{overflow:auto;padding:16px;background:#292d2d;color:#f4f6f7;border-radius:6px}blockquote{margin:1.4em 0;padding-left:18px;border-left:3px solid #df6848}img{max-width:100%;height:auto}figure{margin:1.4em 0}a{color:#386b7b}.task-list{list-style:none;padding-left:0}.task-list input{margin-right:8px}</style></head><body><main><h1>${title}</h1>${content}</main></body></html>`;
    context.header("Cache-Control", "no-store");
    context.header("X-Content-Type-Options", "nosniff");
    context.header("Content-Security-Policy", "default-src 'none'; img-src http: https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    return context.html(html);
  } catch {
    return context.notFound();
  }
}

function markdownEscape(value: string): string {
  return value.replace(/[\\`*_\[\]<>]/g, "\\$&").replace(/^#/gm, "\\#");
}

function markdownInline(nodes: import("../shared/contracts").BlockNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") return "  \n";
      if (node.type !== "text") return markdownNode(node);
      let value = markdownEscape(node.text ?? "");
      for (const mark of node.marks ?? []) {
        switch (mark.type) {
          case "bold": value = `**${value}**`; break;
          case "italic": value = `*${value}*`; break;
          case "strike": value = `~~${value}~~`; break;
          case "code": value = `\`${value}\``; break;
          case "link": {
            const href = typeof mark.attrs?.href === "string" ? mark.attrs.href : "";
            if (href) value = `[${value.replace(/]/g, "\\]")}](${href.replace(/[()]/g, "\\$&")})`;
            break;
          }
          default: break;
        }
      }
      return value;
    })
    .join("");
}

function markdownNode(node: import("../shared/contracts").BlockNode): string {
  const content = node.content ?? [];
  switch (node.type) {
    case "paragraph": return `${markdownInline(content)}\n\n`;
    case "heading": {
      const level = typeof node.attrs?.level === "number" && Number.isInteger(node.attrs.level) ? Math.min(6, Math.max(1, node.attrs.level)) : 2;
      return `${"#".repeat(level)} ${markdownInline(content)}\n\n`;
    }
    case "blockquote": return `${content.map(markdownNode).join("").split("\n").map((line) => line ? `> ${line}` : ">").join("\n")}\n\n`;
    case "bulletList": return `${content.map((item) => `- ${markdownInline(item.content?.flatMap((child) => child.content ?? []) ?? item.content ?? [])}`).join("\n")}\n\n`;
    case "orderedList": return `${content.map((item, index) => `${index + 1}. ${markdownInline(item.content?.flatMap((child) => child.content ?? []) ?? item.content ?? [])}`).join("\n")}\n\n`;
    case "listItem": return `${content.map(markdownNode).join("")}\n`;
    case "taskList": return `${content.map(markdownNode).join("")}\n`;
    case "taskItem": return `- [${node.attrs?.checked === true ? "x" : " "}] ${content.map((child) => child.type === "paragraph" ? markdownInline(child.content ?? []) : markdownNode(child)).join("").trim()}\n`;
    case "codeBlock": return `~~~\n${markdownEscape(content.map((child) => child.text ?? "").join(""))}\n~~~\n\n`;
    case "horizontalRule": return "---\n\n";
    case "image": {
      const src = typeof node.attrs?.src === "string" ? node.attrs.src : "";
      const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
      return `![${markdownEscape(alt)}](${src.replace(/[()]/g, "\\$&")})\n\n`;
    }
    case "hardBreak": return "  \n";
    case "text": return markdownInline([node]);
    default: return "";
  }
}

async function exportPage(context: AppContext, format: "json" | "markdown") {
  try {
    const row = await loadPage(context.env.DB, pathParam(context, "id"));
    if (!row) return jsonError(context, 404, "not_found", "Page not found");
    const detail = await pageDetail(context.env.DB, row);
    if (format === "json") {
      context.header("Content-Type", "application/json; charset=UTF-8");
      context.header("Content-Disposition", `attachment; filename="${row.slug}.json"`);
      return context.body(JSON.stringify(detail));
    }
    const markdown = `# ${detail.title}\n\n${detail.document.content.map(markdownNode).join("")}`.slice(0, MAX_DOCUMENT_BYTES);
    context.header("Content-Type", "text/markdown; charset=UTF-8");
    context.header("Content-Disposition", `attachment; filename="${row.slug}.md"`);
    return context.body(markdown);
  } catch {
    return jsonError(context, 500, "export_error", "Page could not be exported");
  }
}

async function exportWorkspace(context: AppContext, format: "json" | "markdown") {
  try {
    const result = await context.env.DB.prepare("SELECT id, parent_id, title, slug, icon, position, is_archived, is_published, current_revision, created_at, updated_at FROM pages ORDER BY parent_id IS NOT NULL, position ASC, updated_at DESC LIMIT 500").all<PageRow>();
    const pages = [] as PageDetail[];
    for (const row of result.results) {
      pages.push(await pageDetail(context.env.DB, row));
    }
    if (format === "json") {
      context.header("Content-Type", "application/json; charset=UTF-8");
      context.header("Content-Disposition", "attachment; filename=\"potion-workspace.json\"");
      const bounded = { version: 1, exportedAt: nowIso(), pages: [] as PageDetail[] };
      for (const page of pages) {
        const candidate = { ...bounded, pages: [...bounded.pages, page] };
        if (JSON.stringify(candidate).length > MAX_JSON_BODY_BYTES) break;
        bounded.pages.push(page);
      }
      return context.body(JSON.stringify(bounded));
    }
    const markdown = pages.map((page) => `${"#".repeat(Math.max(1, Math.min(6, page.parentId ? 2 : 1)))} ${page.title}\n\n${page.document.content.map(markdownNode).join("")}`).join("\n").slice(0, MAX_DOCUMENT_BYTES);
    context.header("Content-Type", "text/markdown; charset=UTF-8");
    context.header("Content-Disposition", "attachment; filename=\"potion-workspace.md\"");
    return context.body(markdown);
  } catch {
    return jsonError(context, 500, "export_error", "Workspace could not be exported");
  }
}

app.use("/api/*", sameOriginMutationProtection);
app.get("/api/health", (context) => context.json({ ok: true, service: "potion" }));
app.get("/api/session", sessionStatus);
app.get("/api/session/status", sessionStatus);
app.post("/api/bootstrap", bootstrap);
app.post("/api/session/login", login);
app.post("/api/session/logout", logout);
app.delete("/api/session", logout);
app.get("/api/workspace", requireAuth, workspaceState);
app.put("/api/workspace", requireAuth, requireRole("owner"), updateWorkspace);
app.post("/api/invitations/preview", previewInvite);
app.post("/api/invitations/accept", acceptInvite);
app.get("/api/workspace/invitations", requireAuth, requireRole("owner"), workspaceInvitations);
app.post("/api/workspace/invitations", requireAuth, requireRole("owner"), workspaceInvitations);
app.delete("/api/workspace/invitations/:id", requireAuth, requireRole("owner"), revokeWorkspaceInvitation);
app.get("/api/workspace/members", requireAuth, requireRole("owner"), workspaceMembers);
app.patch("/api/workspace/members/:userId", requireAuth, requireRole("owner"), workspaceMembers);
app.delete("/api/workspace/members/:userId", requireAuth, requireRole("owner"), workspaceMembers);
app.get("/api/pages/tree", requireAuth, pageTree);
app.get("/api/pages", requireAuth, listPages);
app.post("/api/pages", requireAuth, requireRole("owner", "editor"), createPage);
app.get("/api/pages/:id", requireAuth, readPage);
app.patch("/api/pages/:id", requireAuth, requireRole("owner", "editor"), (context) => updatePage(context));
app.put("/api/pages/:id", requireAuth, requireRole("owner", "editor"), (context) => updatePage(context));
app.patch("/api/pages/:id/document", requireAuth, requireRole("owner", "editor"), (context) => updatePage(context, true));
app.put("/api/pages/:id/document", requireAuth, requireRole("owner", "editor"), (context) => updatePage(context, true));
app.post("/api/pages/:id/archive", requireAuth, requireRole("owner", "editor"), (context) => archivePage(context, true));
app.post("/api/pages/:id/unarchive", requireAuth, requireRole("owner", "editor"), (context) => archivePage(context, false));
app.get("/api/pages/:id/export.json", requireAuth, (context) => exportPage(context, "json"));
app.get("/api/pages/:id/export.md", requireAuth, (context) => exportPage(context, "markdown"));
app.get("/api/search", requireAuth, searchPages);
app.post("/api/pages/:id/publish", requireAuth, requireRole("owner"), (context) => publishPage(context, true));
app.post("/api/pages/:id/unpublish", requireAuth, requireRole("owner"), (context) => publishPage(context, false));
app.delete("/api/pages/:id/publish", requireAuth, requireRole("owner"), (context) => publishPage(context, false));
app.get("/api/export.json", requireAuth, (context) => exportWorkspace(context, "json"));
app.get("/api/export.md", requireAuth, (context) => exportWorkspace(context, "markdown"));
app.get("/p/:slug", publicPage);
app.all("*", (context) => context.env.ASSETS.fetch(context.req.raw));

export { app };
export default app;
