import {
  SESSION_TTL_SECONDS,
  createSessionToken,
  hashSessionToken,
  signSessionToken,
  verifyAccountPassword,
  verifyConfiguredPassword,
  verifyPbkdf2Password,
  verifySignedSession,
  type PasswordEnvironment,
} from "./security";

export type WorkspaceRole = "owner" | "editor" | "viewer";

export interface AccountRow {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  password_hash: string;
  status: "active" | "disabled";
}

export interface MembershipRow {
  user_id: string;
  role: WorkspaceRole;
}

export interface AuthenticatedUser {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  role: WorkspaceRole;
}

export interface LoadedUserSession extends AuthenticatedUser {
  token: string;
  expiresAt: number;
}

export interface CreatedUserSession {
  token: string;
  signedToken: string;
  expiresAt: number;
}

export interface OwnerBootstrapInput {
  userId: string;
  membershipId: string;
  username: string;
  displayName: string;
  email?: string | null;
  passwordHash: string;
  sessionSecret: string;
  now?: number;
}

export interface AuthThrottlePolicy {
  maxFailures?: number;
  windowSeconds?: number;
  lockSeconds?: number;
}

export interface AuthThrottleState {
  allowed: boolean;
  retryAfterSeconds: number;
}

interface SessionWithUserRow {
  token_hash: string;
  expires_at: number;
  user_id: string;
  username: string;
  display_name: string;
  email: string | null;
  role: WorkspaceRole;
}

interface ThrottleRow {
  failure_count: number;
  window_started_at: number;
  locked_until: number | null;
}

const DEFAULT_THROTTLE_POLICY: Required<AuthThrottlePolicy> = {
  maxFailures: 8,
  windowSeconds: 15 * 60,
  lockSeconds: 15 * 60,
};

function unixSeconds(now = Date.now()): number {
  return Math.floor(now / 1_000);
}

function throttlePolicy(policy: AuthThrottlePolicy): Required<AuthThrottlePolicy> {
  const merged = { ...DEFAULT_THROTTLE_POLICY, ...policy };
  if (!Number.isSafeInteger(merged.maxFailures) || merged.maxFailures < 1 || merged.maxFailures > 100) {
    throw new Error("auth throttle maxFailures is invalid");
  }
  if (!Number.isSafeInteger(merged.windowSeconds) || merged.windowSeconds < 1 || merged.windowSeconds > 86_400) {
    throw new Error("auth throttle windowSeconds is invalid");
  }
  if (!Number.isSafeInteger(merged.lockSeconds) || merged.lockSeconds < 1 || merged.lockSeconds > 86_400) {
    throw new Error("auth throttle lockSeconds is invalid");
  }
  return merged;
}

export function canonicalAccountIdentifier(value: string): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const canonical = value.trim().toLowerCase();
  return canonical.length > 0 && canonical.length <= 254 ? canonical : null;
}

export async function ownerExists(db: D1Database): Promise<boolean> {
  const row = await db.prepare("SELECT 1 AS present FROM workspace_memberships WHERE role = 'owner' LIMIT 1").first<{ present: number }>();
  return Boolean(row);
}

export async function verifyLegacyBootstrapPassword(
  env: PasswordEnvironment,
  request: Request,
  password: string,
): Promise<boolean> {
  const bootstrapHash = env.BOOTSTRAP_PASSWORD_HASH?.trim();
  if (bootstrapHash) {
    if (password.length === 0 || password.length > 512) {
      return false;
    }
    try {
      return await verifyPbkdf2Password(password, bootstrapHash);
    } catch {
      return false;
    }
  }
  return verifyConfiguredPassword(env, request, password);
}

export async function findAccountForLogin(db: D1Database, identifier: string): Promise<AccountRow | null> {
  const canonical = canonicalAccountIdentifier(identifier);
  if (!canonical) {
    return null;
  }
  return db.prepare(
    "SELECT id, username, display_name, email, password_hash, status FROM users WHERE username_key = ?1 OR email_key = ?1 LIMIT 1",
  ).bind(canonical).first<AccountRow>();
}

export async function authenticateAccount(db: D1Database, identifier: string, password: string): Promise<AccountRow | null> {
  const account = await findAccountForLogin(db, identifier);
  if (!account || account.status !== "active" || !(await verifyAccountPassword(password, account.password_hash))) {
    return null;
  }
  return account;
}

export async function bootstrapOwnerAccount(db: D1Database, input: OwnerBootstrapInput): Promise<CreatedUserSession> {
  const now = input.now ?? unixSeconds();
  const createdAt = new Date(now * 1_000).toISOString();
  const usernameKey = canonicalAccountIdentifier(input.username);
  const emailKey = input.email ? canonicalAccountIdentifier(input.email) : null;
  if (!usernameKey || !input.displayName.trim() || (input.email !== undefined && input.email !== null && !emailKey)) {
    throw new Error("owner bootstrap account is invalid");
  }
  const token = await createSessionToken();
  const tokenHash = await hashSessionToken(token);
  const expiresAt = now + SESSION_TTL_SECONDS;
  await db.batch([
    db.prepare(
      "INSERT INTO users(id, username, username_key, display_name, email, email_key, password_hash, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', ?8, ?8)",
    ).bind(input.userId, input.username, usernameKey, input.displayName.trim(), input.email ?? null, emailKey, input.passwordHash, createdAt),
    db.prepare(
      "INSERT INTO workspace_memberships(id, workspace_id, user_id, role, created_at, updated_at) VALUES (?1, 1, ?2, 'owner', ?3, ?3)",
    ).bind(input.membershipId, input.userId, createdAt),
    db.prepare(
      "INSERT INTO sessions(token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?4)",
    ).bind(tokenHash, input.userId, expiresAt, now),
  ]);
  return { token, signedToken: await signSessionToken(token, input.sessionSecret), expiresAt };
}

export async function createUserSession(
  db: D1Database,
  userId: string,
  sessionSecret: string,
  now = unixSeconds(),
): Promise<CreatedUserSession> {
  const token = await createSessionToken();
  const tokenHash = await hashSessionToken(token);
  const expiresAt = now + SESSION_TTL_SECONDS;
  await db.prepare(
    "INSERT INTO sessions(token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?4)",
  ).bind(tokenHash, userId, expiresAt, now).run();
  return { token, signedToken: await signSessionToken(token, sessionSecret), expiresAt };
}

export async function loadUserSession(
  db: D1Database,
  signedToken: string | null | undefined,
  sessionSecret: string,
  now = unixSeconds(),
): Promise<LoadedUserSession | null> {
  if (!signedToken) {
    return null;
  }
  const token = await verifySignedSession(signedToken, sessionSecret);
  if (!token) {
    return null;
  }
  const tokenHash = await hashSessionToken(token);
  const session = await db.prepare(
    "SELECT s.token_hash, s.expires_at, u.id AS user_id, u.username, u.display_name, u.email, m.role FROM sessions s JOIN users u ON u.id = s.user_id JOIN workspace_memberships m ON m.user_id = u.id WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND u.status = 'active' LIMIT 1",
  ).bind(tokenHash, now).first<SessionWithUserRow>();
  if (!session) {
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?1 AND expires_at <= ?2").bind(tokenHash, now).run();
    return null;
  }
  await db.prepare("UPDATE sessions SET last_seen_at = ?1 WHERE token_hash = ?2").bind(now, tokenHash).run();
  return {
    token,
    id: session.user_id,
    username: session.username,
    displayName: session.display_name,
    email: session.email,
    role: session.role,
    expiresAt: session.expires_at,
  };
}

export async function deleteUserSession(db: D1Database, token: string): Promise<void> {
  const tokenHash = await hashSessionToken(token);
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?1").bind(tokenHash).run();
}

export async function activeUserMembership(db: D1Database, userId: string): Promise<AuthenticatedUser | null> {
  return db.prepare(
    "SELECT u.id, u.username, u.display_name AS displayName, u.email, m.role FROM users u JOIN workspace_memberships m ON m.user_id = u.id WHERE u.id = ?1 AND u.status = 'active' LIMIT 1",
  ).bind(userId).first<AuthenticatedUser>();
}

export async function checkAuthThrottle(
  db: D1Database,
  keyHash: string,
  now = unixSeconds(),
): Promise<AuthThrottleState> {
  const row = await db.prepare(
    "SELECT failure_count, window_started_at, locked_until FROM auth_throttles WHERE throttle_key = ?1 LIMIT 1",
  ).bind(keyHash).first<ThrottleRow>();
  if (!row || row.locked_until === null || row.locked_until <= now) {
    return { allowed: true, retryAfterSeconds: 0 };
  }
  return { allowed: false, retryAfterSeconds: row.locked_until - now };
}

export async function hashAuthThrottleKey(value: string): Promise<string> {
  return hashSessionToken(value);
}

export async function recordAuthFailure(
  db: D1Database,
  keyHash: string,
  policy: AuthThrottlePolicy = {},
  now = unixSeconds(),
): Promise<AuthThrottleState> {
  const resolved = throttlePolicy(policy);
  const initialLockedUntil = resolved.maxFailures === 1 ? now + resolved.lockSeconds : null;
  await db.prepare(
    "INSERT INTO auth_throttles(throttle_key, failure_count, window_started_at, locked_until, updated_at) VALUES (?1, 1, ?2, ?3, ?2) ON CONFLICT(throttle_key) DO UPDATE SET failure_count = CASE WHEN auth_throttles.locked_until IS NOT NULL AND auth_throttles.locked_until > ?2 THEN auth_throttles.failure_count WHEN auth_throttles.window_started_at + ?4 <= ?2 THEN 1 ELSE auth_throttles.failure_count + 1 END, window_started_at = CASE WHEN auth_throttles.locked_until IS NOT NULL AND auth_throttles.locked_until > ?2 THEN auth_throttles.window_started_at WHEN auth_throttles.window_started_at + ?4 <= ?2 THEN ?2 ELSE auth_throttles.window_started_at END, locked_until = CASE WHEN auth_throttles.locked_until IS NOT NULL AND auth_throttles.locked_until > ?2 THEN auth_throttles.locked_until WHEN auth_throttles.window_started_at + ?4 <= ?2 THEN ?3 WHEN auth_throttles.failure_count + 1 >= ?5 THEN ?6 ELSE NULL END, updated_at = ?2",
  ).bind(keyHash, now, initialLockedUntil, resolved.windowSeconds, resolved.maxFailures, now + resolved.lockSeconds).run();
  return checkAuthThrottle(db, keyHash, now);
}

export async function clearAuthFailures(db: D1Database, keyHash: string): Promise<void> {
  await db.prepare("DELETE FROM auth_throttles WHERE throttle_key = ?1").bind(keyHash).run();
}
