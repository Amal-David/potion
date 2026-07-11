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
  createSessionToken,
  hashSessionToken,
  readCookie,
  serializeSessionCookie,
  signSessionToken,
  verifyConfiguredPassword,
  verifySignedSession,
} from "./security";

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  OWNER_PASSWORD_HASH?: string;
  OWNER_PASSWORD?: string;
  SESSION_SECRET: string;
}

interface Variables {
  sessionToken: string;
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

interface SessionRow {
  token_hash: string;
  expires_at: number;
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
const LOGIN_WINDOW_MS = 15 * 60 * 1_000;
const LOGIN_MAX_FAILURES = 8;

const loginFailures = new Map<string, { count: number; resetAt: number }>();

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

function loginAllowed(key: string): boolean {
  const now = Date.now();
  const current = loginFailures.get(key);
  if (!current || current.resetAt <= now) {
    loginFailures.delete(key);
    return true;
  }
  return current.count < LOGIN_MAX_FAILURES;
}

function recordLoginFailure(key: string): void {
  const now = Date.now();
  const current = loginFailures.get(key);
  if (!current || current.resetAt <= now) {
    loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    current.count += 1;
  }
}

function clearLoginFailures(key: string): void {
  loginFailures.delete(key);
}

async function sessionTokenFromRequest(env: Env, context: AppContext): Promise<string | null> {
  const cookie = readCookie(context.req.header("Cookie"));
  if (!cookie) {
    return null;
  }
  const token = await verifySignedSession(cookie, env.SESSION_SECRET);
  if (!token) {
    return null;
  }
  const tokenHash = await hashSessionToken(token);
  const session = await env.DB.prepare("SELECT token_hash, expires_at FROM sessions WHERE token_hash = ?1").bind(tokenHash).first<SessionRow>();
  if (!session || session.expires_at <= Math.floor(Date.now() / 1_000)) {
    if (session) {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?1").bind(tokenHash).run();
    }
    return null;
  }
  return token;
}

const requireAuth: MiddlewareHandler = async (context, next) => {
  try {
    const token = await sessionTokenFromRequest(context.env, context);
    if (!token) {
      return jsonError(context, 401, "unauthenticated", "Authentication is required");
    }
    context.set("sessionToken", token);
    await next();
  } catch {
    return jsonError(context, 500, "session_unavailable", "Session verification is unavailable");
  }
};

async function sessionStatus(context: AppContext) {
  try {
    return context.json({ authenticated: Boolean(await sessionTokenFromRequest(context.env, context)) } satisfies SessionState);
  } catch {
    return context.json({ authenticated: false } satisfies SessionState);
  }
}

async function login(context: AppContext) {
  const key = clientKey(context);
  if (!loginAllowed(key)) {
    return jsonError(context, 429, "too_many_attempts", "Too many login attempts");
  }
  try {
    const payload = asRecord(await readJsonBody(context));
    const passwordValue = payload.password ?? payload.passphrase;
    if (typeof passwordValue !== "string" || passwordValue.length === 0 || passwordValue.length > 512) {
      recordLoginFailure(key);
      return jsonError(context, 401, "invalid_credentials", "Invalid credentials");
    }
    const valid = await verifyConfiguredPassword(context.env, context.req.raw, passwordValue);
    if (!valid) {
      recordLoginFailure(key);
      return jsonError(context, 401, "invalid_credentials", "Invalid credentials");
    }
    const token = await createSessionToken();
    const tokenHash = await hashSessionToken(token);
    const now = Math.floor(Date.now() / 1_000);
    await context.env.DB.prepare("INSERT INTO sessions(token_hash, expires_at, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?3)").bind(tokenHash, now + SESSION_TTL_SECONDS, now).run();
    const signed = await signSessionToken(token, context.env.SESSION_SECRET);
    context.header("Set-Cookie", serializeSessionCookie(signed, context.req.url, SESSION_TTL_SECONDS));
    clearLoginFailures(key);
    return context.json({ authenticated: true } satisfies SessionState);
  } catch (error) {
    if (error instanceof DocumentValidationError) {
      return jsonError(context, 400, "invalid_request", error.message);
    }
    return jsonError(context, 500, "auth_not_configured", "Authentication is not configured");
  }
}

async function logout(context: AppContext) {
  try {
    const cookie = readCookie(context.req.header("Cookie"));
    const token = cookie ? await verifySignedSession(cookie, context.env.SESSION_SECRET) : null;
    if (token) {
      const tokenHash = await hashSessionToken(token);
      await context.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?1").bind(tokenHash).run();
    }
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
      name: row?.name ?? "Quillflare",
      useCase: row?.use_case ?? null,
    } satisfies WorkspaceState);
  } catch {
    return jsonError(context, 500, "persistence_error", "Workspace settings could not be loaded");
  }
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
}

function parsePageChanges(payload: Record<string, unknown>, documentOnly = false): PageChanges {
  if (documentOnly && payload.type === "doc") {
    return { document: readDocument(payload) };
  }
  allowedKeys(payload, documentOnly ? ["document"] : ["title", "slug", "parentId", "icon", "position", "isArchived", "document", "content"]);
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
      context.header("Content-Disposition", "attachment; filename=\"quillflare-workspace.json\"");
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
    context.header("Content-Disposition", "attachment; filename=\"quillflare-workspace.md\"");
    return context.body(markdown);
  } catch {
    return jsonError(context, 500, "export_error", "Workspace could not be exported");
  }
}

app.use("/api/*", sameOriginMutationProtection);
app.get("/api/health", (context) => context.json({ ok: true, service: "quillflare" }));
app.get("/api/session", sessionStatus);
app.get("/api/session/status", sessionStatus);
app.post("/api/session/login", login);
app.post("/api/session/logout", logout);
app.delete("/api/session", logout);
app.get("/api/workspace", requireAuth, workspaceState);
app.put("/api/workspace", requireAuth, updateWorkspace);
app.get("/api/pages/tree", requireAuth, pageTree);
app.get("/api/pages", requireAuth, listPages);
app.post("/api/pages", requireAuth, createPage);
app.get("/api/pages/:id", requireAuth, readPage);
app.patch("/api/pages/:id", requireAuth, (context) => updatePage(context));
app.put("/api/pages/:id", requireAuth, (context) => updatePage(context));
app.patch("/api/pages/:id/document", requireAuth, (context) => updatePage(context, true));
app.put("/api/pages/:id/document", requireAuth, (context) => updatePage(context, true));
app.post("/api/pages/:id/archive", requireAuth, (context) => archivePage(context, true));
app.post("/api/pages/:id/unarchive", requireAuth, (context) => archivePage(context, false));
app.get("/api/pages/:id/export.json", requireAuth, (context) => exportPage(context, "json"));
app.get("/api/pages/:id/export.md", requireAuth, (context) => exportPage(context, "markdown"));
app.get("/api/search", requireAuth, searchPages);
app.post("/api/pages/:id/publish", requireAuth, (context) => publishPage(context, true));
app.post("/api/pages/:id/unpublish", requireAuth, (context) => publishPage(context, false));
app.delete("/api/pages/:id/publish", requireAuth, (context) => publishPage(context, false));
app.get("/api/export.json", requireAuth, (context) => exportWorkspace(context, "json"));
app.get("/api/export.md", requireAuth, (context) => exportWorkspace(context, "markdown"));
app.get("/p/:slug", publicPage);
app.all("*", (context) => context.env.ASSETS.fetch(context.req.raw));

export { app };
export default app;
