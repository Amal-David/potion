PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  email TEXT,
  email_key TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (length(trim(username)) > 0),
  CHECK (length(trim(username_key)) > 0),
  CHECK (length(trim(display_name)) > 0),
  CHECK ((email IS NULL AND email_key IS NULL) OR (email IS NOT NULL AND email_key IS NOT NULL))
);

CREATE TABLE workspace_memberships (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id INTEGER NOT NULL DEFAULT 1 REFERENCES workspace_settings(id) ON DELETE RESTRICT CHECK (workspace_id = 1),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, user_id)
);

-- Application bootstrap creates the first owner; this prevents a second owner.
CREATE UNIQUE INDEX idx_workspace_memberships_one_owner
  ON workspace_memberships(workspace_id)
  WHERE role = 'owner';
CREATE INDEX idx_workspace_memberships_user ON workspace_memberships(user_id, workspace_id);

CREATE TABLE workspace_invitations (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id INTEGER NOT NULL DEFAULT 1 REFERENCES workspace_settings(id) ON DELETE RESTRICT CHECK (workspace_id = 1),
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  delivery_email TEXT,
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at INTEGER NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'not_requested'
    CHECK (delivery_status IN ('not_requested', 'not_configured', 'pending', 'sent', 'failed')),
  delivery_error TEXT,
  delivery_sent_at INTEGER,
  accepted_at INTEGER,
  revoked_at INTEGER,
  accepted_membership_id TEXT UNIQUE REFERENCES workspace_memberships(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (expires_at > 0),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);

CREATE INDEX idx_workspace_invitations_active
  ON workspace_invitations(workspace_id, expires_at)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX idx_workspace_invitations_creator ON workspace_invitations(created_by_user_id, created_at DESC);
CREATE INDEX idx_workspace_invitations_delivery
  ON workspace_invitations(delivery_status, updated_at)
  WHERE delivery_status IN ('pending', 'failed');

-- Sessions were anonymous before collaboration. Do not attribute old tokens to a user.
ALTER TABLE sessions RENAME TO sessions_legacy_0003;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  CHECK (expires_at > created_at),
  CHECK (last_seen_at >= created_at)
);

DROP TABLE sessions_legacy_0003;

CREATE INDEX idx_sessions_expiry ON sessions(expires_at);
CREATE INDEX idx_sessions_user_expiry ON sessions(user_id, expires_at);

CREATE TABLE auth_throttles (
  throttle_key TEXT PRIMARY KEY NOT NULL,
  failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  window_started_at INTEGER NOT NULL,
  locked_until INTEGER,
  updated_at INTEGER NOT NULL,
  CHECK (window_started_at >= 0),
  CHECK (updated_at >= window_started_at),
  CHECK (locked_until IS NULL OR locked_until >= window_started_at)
);

CREATE INDEX idx_auth_throttles_locked_until ON auth_throttles(locked_until);
