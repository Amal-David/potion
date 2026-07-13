PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  icon TEXT,
  position REAL NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0, 1)),
  current_revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS page_documents (
  page_id TEXT PRIMARY KEY NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  document_json TEXT NOT NULL CHECK (json_valid(document_json)),
  plain_text TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS revisions (
  id TEXT PRIMARY KEY NOT NULL,
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  document_json TEXT NOT NULL CHECK (json_valid(document_json)),
  plain_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (page_id, revision)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS publishes (
  page_id TEXT PRIMARY KEY NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  public_slug TEXT NOT NULL UNIQUE,
  is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0, 1)),
  source_revision INTEGER NOT NULL DEFAULT 0,
  published_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pages_parent_position ON pages(parent_id, position, updated_at);
CREATE INDEX IF NOT EXISTS idx_pages_active_updated ON pages(is_archived, updated_at);
CREATE INDEX IF NOT EXISTS idx_pages_title ON pages(title);
CREATE INDEX IF NOT EXISTS idx_page_documents_plain_text ON page_documents(plain_text);
CREATE INDEX IF NOT EXISTS idx_revisions_page_created ON revisions(page_id, revision DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_publishes_public_active ON publishes(public_slug, is_published);

CREATE VIRTUAL TABLE IF NOT EXISTS page_search USING fts5(
  page_id UNINDEXED,
  title,
  plain_text,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS pages_search_insert
AFTER INSERT ON pages
BEGIN
  INSERT INTO page_search(page_id, title, plain_text)
  SELECT NEW.id, NEW.title, COALESCE((SELECT plain_text FROM page_documents WHERE page_id = NEW.id), '');
END;
CREATE TRIGGER IF NOT EXISTS pages_search_update
AFTER UPDATE OF title ON pages
BEGIN
  DELETE FROM page_search WHERE page_id = NEW.id;
  INSERT INTO page_search(page_id, title, plain_text)
  SELECT NEW.id, NEW.title, COALESCE((SELECT plain_text FROM page_documents WHERE page_id = NEW.id), '');
END;

CREATE TRIGGER IF NOT EXISTS pages_search_delete
AFTER DELETE ON pages
BEGIN
  DELETE FROM page_search WHERE page_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS page_documents_search_insert
AFTER INSERT ON page_documents
BEGIN
  DELETE FROM page_search WHERE page_id = NEW.page_id;
  INSERT INTO page_search(page_id, title, plain_text)
  SELECT p.id, p.title, NEW.plain_text FROM pages p WHERE p.id = NEW.page_id;
END;

CREATE TRIGGER IF NOT EXISTS page_documents_search_update
AFTER UPDATE OF plain_text ON page_documents
BEGIN
  DELETE FROM page_search WHERE page_id = NEW.page_id;
  INSERT INTO page_search(page_id, title, plain_text)
  SELECT p.id, p.title, NEW.plain_text FROM pages p WHERE p.id = NEW.page_id;
END;
