export type WorkspaceRole = "owner" | "editor" | "viewer";
export type InvitationRole = "editor" | "viewer";
export type InvitationState = "valid" | "expired" | "revoked" | "accepted";

export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface CollaborationDatabase {
  prepare(query: string): D1Statement;
  batch<T = unknown>(statements: D1Statement[]): Promise<T[]>;
}

interface MembershipRow {
  user_id: string;
  username: string;
  email: string | null;
  role: WorkspaceRole;
  created_at: string;
}

interface InvitationRow {
  id: string;
  role: InvitationRole;
  email: string | null;
  expires_at: number;
  created_at: string;
  revoked_at: number | null;
  accepted_at: number | null;
}

export interface CollaborationMember extends MembershipRow {}

export interface InvitationSummary {
  id: string;
  role: InvitationRole;
  email: string | null;
  expiresAt: number;
  createdAt: string;
  revokedAt: number | null;
  acceptedAt: number | null;
  state: InvitationState;
}

export interface CreateInvitationInput {
  role: InvitationRole;
  expiresInSeconds?: number;
  email?: string;
}

export interface CreatedInvitation extends InvitationSummary {
  token: string;
}

export interface AcceptInvitationInput {
  token: string;
  userId: string;
  membershipId?: string;
  username: string;
  displayName?: string;
  email?: string;
  passwordHash: string;
}

export type AcceptInvitationResult =
  | { outcome: "accepted"; invitation: InvitationSummary }
  | { outcome: InvitationState; invitation: InvitationSummary | null }
  | { outcome: "username_taken" | "email_taken" };

export class CollaborationError extends Error {
  constructor(public readonly code: "forbidden" | "owner_protected" | "not_found" | "invalid_input") {
    super(code);
    this.name = "CollaborationError";
  }
}

export const MIN_INVITATION_TTL_SECONDS = 15 * 60;
export const DEFAULT_INVITATION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const MAX_INVITATION_TTL_SECONDS = 30 * 24 * 60 * 60;

function nowSeconds(): number {
  return Math.floor(Date.now() / 1_000);
}

function nowIso(): string {
  return new Date().toISOString();
}

function invitationState(row: InvitationRow, now = nowSeconds()): InvitationState {
  if (row.revoked_at !== null) return "revoked";
  if (row.accepted_at !== null) return "accepted";
  if (row.expires_at <= now) return "expired";
  return "valid";
}

function toInvitationSummary(row: InvitationRow): InvitationSummary {
  return {
    id: row.id,
    role: row.role,
    email: row.email,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
    acceptedAt: row.accepted_at,
    state: invitationState(row),
  };
}

function normalizeEmail(email: string | undefined): string | null {
  if (email === undefined || email.trim() === "") return null;
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new CollaborationError("invalid_input");
  }
  return normalized;
}

function assertInvitationRole(role: string): asserts role is InvitationRole {
  if (role !== "editor" && role !== "viewer") throw new CollaborationError("invalid_input");
}

function assertTtl(seconds: number): void {
  if (!Number.isInteger(seconds) || seconds < MIN_INVITATION_TTL_SECONDS || seconds > MAX_INVITATION_TTL_SECONDS) {
    throw new CollaborationError("invalid_input");
  }
}

function assertAccountInput(input: AcceptInvitationInput): void {
  if (!input.token || !input.userId || !input.passwordHash || !/^[a-zA-Z0-9_-]{3,64}$/.test(input.username)) {
    throw new CollaborationError("invalid_input");
  }
  normalizeEmail(input.email);
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function createRawToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function ownerMembership(db: CollaborationDatabase, actorId: string): Promise<void> {
  const membership = await db.prepare("SELECT role FROM workspace_memberships WHERE workspace_id = 1 AND user_id = ?1").bind(actorId).first<{ role: WorkspaceRole }>();
  if (membership?.role !== "owner") throw new CollaborationError("forbidden");
}

async function invitationByHash(db: CollaborationDatabase, tokenHash: string): Promise<InvitationRow | null> {
  return db.prepare("SELECT id, role, delivery_email AS email, expires_at, created_at, revoked_at, accepted_at FROM workspace_invitations WHERE workspace_id = 1 AND token_hash = ?1").bind(tokenHash).first<InvitationRow>();
}

export async function listMembers(db: CollaborationDatabase, actorId: string): Promise<CollaborationMember[]> {
  await ownerMembership(db, actorId);
  const members = await db.prepare(
    "SELECT m.user_id, u.username, u.email, m.role, m.created_at FROM workspace_memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = 1 ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, u.username COLLATE NOCASE",
  ).all<MembershipRow>();
  return members.results;
}

export async function changeMemberRole(db: CollaborationDatabase, actorId: string, targetUserId: string, role: InvitationRole): Promise<void> {
  assertInvitationRole(role);
  await ownerMembership(db, actorId);
  const result = await db.prepare("UPDATE workspace_memberships SET role = ?1, updated_at = ?2 WHERE workspace_id = 1 AND user_id = ?3 AND role != 'owner'").bind(role, nowIso(), targetUserId).run();
  if ((result.meta?.changes ?? 0) === 1) return;
  const currentTarget = await db.prepare("SELECT role FROM workspace_memberships WHERE workspace_id = 1 AND user_id = ?1").bind(targetUserId).first<{ role: WorkspaceRole }>();
  if (currentTarget?.role === "owner") throw new CollaborationError("owner_protected");
  throw new CollaborationError("not_found");
}

export async function removeMember(db: CollaborationDatabase, actorId: string, targetUserId: string): Promise<void> {
  await ownerMembership(db, actorId);
  const target = await db.prepare("SELECT role FROM workspace_memberships WHERE workspace_id = 1 AND user_id = ?1").bind(targetUserId).first<{ role: WorkspaceRole }>();
  if (!target) throw new CollaborationError("not_found");
  if (target.role === "owner") throw new CollaborationError("owner_protected");
  const results = await db.batch<{ meta?: { changes?: number } }>([
    db.prepare("DELETE FROM sessions WHERE user_id = ?1 AND EXISTS (SELECT 1 FROM workspace_memberships WHERE workspace_id = 1 AND user_id = ?1 AND role != 'owner')").bind(targetUserId),
    db.prepare("DELETE FROM workspace_memberships WHERE workspace_id = 1 AND user_id = ?1 AND role != 'owner'").bind(targetUserId),
  ]);
  // Foreign-key actions may be included in D1's change count.
  if ((results[1]?.meta?.changes ?? 0) >= 1) return;
  const currentTarget = await db.prepare("SELECT role FROM workspace_memberships WHERE workspace_id = 1 AND user_id = ?1").bind(targetUserId).first<{ role: WorkspaceRole }>();
  if (currentTarget?.role === "owner") throw new CollaborationError("owner_protected");
  throw new CollaborationError("not_found");
}

export async function listInvitations(db: CollaborationDatabase, actorId: string): Promise<InvitationSummary[]> {
  await ownerMembership(db, actorId);
  const invitations = await db.prepare("SELECT id, role, delivery_email AS email, expires_at, created_at, revoked_at, accepted_at FROM workspace_invitations WHERE workspace_id = 1 ORDER BY created_at DESC").all<InvitationRow>();
  return invitations.results.map(toInvitationSummary);
}

export async function createInvitation(db: CollaborationDatabase, actorId: string, input: CreateInvitationInput): Promise<CreatedInvitation> {
  assertInvitationRole(input.role);
  const expiresInSeconds = input.expiresInSeconds ?? DEFAULT_INVITATION_TTL_SECONDS;
  assertTtl(expiresInSeconds);
  const email = normalizeEmail(input.email);
  await ownerMembership(db, actorId);
  const createdAt = nowIso();
  const expiresAt = nowSeconds() + expiresInSeconds;
  const token = createRawToken();
  const row: InvitationRow = {
    id: crypto.randomUUID(),
    role: input.role,
    email,
    expires_at: expiresAt,
    created_at: createdAt,
    revoked_at: null,
    accepted_at: null,
  };
  await db.prepare("INSERT INTO workspace_invitations (id, workspace_id, token_hash, role, delivery_email, created_by_user_id, expires_at, created_at, updated_at) VALUES (?1, 1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)")
    .bind(row.id, await sha256(token), row.role, row.email, actorId, row.expires_at, row.created_at).run();
  return { ...toInvitationSummary(row), token };
}

export async function revokeInvitation(db: CollaborationDatabase, actorId: string, invitationId: string): Promise<InvitationSummary> {
  await ownerMembership(db, actorId);
  const row = await db.prepare("SELECT id, role, delivery_email AS email, expires_at, created_at, revoked_at, accepted_at FROM workspace_invitations WHERE workspace_id = 1 AND id = ?1").bind(invitationId).first<InvitationRow>();
  if (!row) throw new CollaborationError("not_found");
  if (row.accepted_at === null && row.revoked_at === null) {
    const revokedAt = nowSeconds();
    const result = await db.prepare("UPDATE workspace_invitations SET revoked_at = ?1, updated_at = ?2 WHERE workspace_id = 1 AND id = ?3 AND accepted_at IS NULL AND revoked_at IS NULL").bind(revokedAt, nowIso(), invitationId).run();
    if ((result.meta?.changes ?? 0) === 1) {
      row.revoked_at = revokedAt;
    } else {
      const current = await db.prepare("SELECT id, role, delivery_email AS email, expires_at, created_at, revoked_at, accepted_at FROM workspace_invitations WHERE workspace_id = 1 AND id = ?1").bind(invitationId).first<InvitationRow>();
      if (!current) throw new CollaborationError("not_found");
      return toInvitationSummary(current);
    }
  }
  return toInvitationSummary(row);
}

export async function previewInvitation(db: CollaborationDatabase, token: string): Promise<InvitationSummary | null> {
  if (!token) return null;
  const invitation = await invitationByHash(db, await sha256(token));
  return invitation ? toInvitationSummary(invitation) : null;
}

export async function acceptInvitation(db: CollaborationDatabase, input: AcceptInvitationInput): Promise<AcceptInvitationResult> {
  assertAccountInput(input);
  const email = normalizeEmail(input.email);
  const tokenHash = await sha256(input.token);
  const invitation = await invitationByHash(db, tokenHash);
  if (!invitation) return { outcome: "expired", invitation: null };
  const initialSummary = toInvitationSummary(invitation);
  if (initialSummary.state !== "valid") return { outcome: initialSummary.state, invitation: initialSummary };

  const racedUsernameConflict = await db.prepare("SELECT id FROM users WHERE username_key = ?1").bind(input.username.trim().toLowerCase()).first<{ id: string }>();
  if (racedUsernameConflict) return { outcome: "username_taken" };
  if (email) {
    const racedEmailConflict = await db.prepare("SELECT id FROM users WHERE email_key = ?1").bind(email).first<{ id: string }>();
    if (racedEmailConflict) return { outcome: "email_taken" };
  }

  const acceptedAt = nowSeconds();
  const acceptedAtIso = nowIso();
  const usernameKey = input.username.trim().toLowerCase();
  const emailKey = email;
  const membershipId = input.membershipId ?? crypto.randomUUID();
  const displayName = input.displayName?.trim() || input.username;
  let results: Array<{ meta?: { changes?: number } }>;
  try {
    /* D1 batch statements execute sequentially as one transaction. Membership insertion depends on the user insert, and invite consumption depends on that membership insertion; a uniqueness race therefore rolls back and leaves the invite valid. */
    results = await db.batch<{ meta?: { changes?: number } }>([
      db.prepare("INSERT INTO users (id, username, username_key, display_name, email, email_key, password_hash, status, created_at, updated_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', ?8, ?8 FROM workspace_invitations WHERE workspace_id = 1 AND token_hash = ?9 AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at > ?10").bind(input.userId, input.username, usernameKey, displayName, email, emailKey, input.passwordHash, acceptedAtIso, tokenHash, acceptedAt),
      db.prepare("INSERT INTO workspace_memberships (id, workspace_id, user_id, role, created_at, updated_at) SELECT ?1, 1, ?2, role, ?3, ?3 FROM workspace_invitations WHERE workspace_id = 1 AND token_hash = ?4 AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at > ?5 AND changes() = 1").bind(membershipId, input.userId, acceptedAtIso, tokenHash, acceptedAt),
      db.prepare("UPDATE workspace_invitations SET accepted_at = ?1, accepted_membership_id = ?2, updated_at = ?3 WHERE workspace_id = 1 AND token_hash = ?4 AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at > ?1 AND changes() = 1").bind(acceptedAt, membershipId, acceptedAtIso, tokenHash),
    ]);
  } catch (error) {
    const usernameConflict = await db.prepare("SELECT id FROM users WHERE username_key = ?1").bind(usernameKey).first<{ id: string }>();
    if (usernameConflict) return { outcome: "username_taken" };
    if (email) {
      const emailConflict = await db.prepare("SELECT id FROM users WHERE email_key = ?1").bind(email).first<{ id: string }>();
      if (emailConflict) return { outcome: "email_taken" };
    }
    throw error;
  }
  if ((results[1]?.meta?.changes ?? 0) === 1) {
    return { outcome: "accepted", invitation: { ...initialSummary, acceptedAt, state: "accepted" } };
  }

  const current = await invitationByHash(db, tokenHash);
  if (!current) return { outcome: "expired", invitation: null };
  const currentState = invitationState(current);
  if (currentState !== "valid") return { outcome: currentState, invitation: toInvitationSummary(current) };
  const usernameConflict = await db.prepare("SELECT id FROM users WHERE username_key = ?1").bind(usernameKey).first<{ id: string }>();
  if (usernameConflict) return { outcome: "username_taken" };
  if (email) {
    const emailConflict = await db.prepare("SELECT id FROM users WHERE email_key = ?1").bind(email).first<{ id: string }>();
    if (emailConflict) return { outcome: "email_taken" };
  }
  return { outcome: "valid", invitation: toInvitationSummary(current) };
}
