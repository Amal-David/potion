PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id INTEGER NOT NULL DEFAULT 1 CHECK (workspace_id = 1),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_properties (
  id TEXT PRIMARY KEY NOT NULL,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('text', 'number', 'date', 'select', 'checkbox', 'url')),
  options_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(options_json) AND json_type(options_json) = 'array'),
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (collection_id, id)
);

CREATE TABLE IF NOT EXISTS collection_views (
  id TEXT PRIMARY KEY NOT NULL,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('table', 'list', 'board')),
  config_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config_json) AND json_type(config_json) = 'object'),
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (collection_id, id)
);

CREATE TABLE IF NOT EXISTS collection_rows (
  id TEXT PRIMARY KEY NOT NULL,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (collection_id, id),
  UNIQUE (collection_id, page_id)
);

CREATE TABLE IF NOT EXISTS collection_values (
  collection_id TEXT NOT NULL,
  row_id TEXT NOT NULL,
  property_id TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (row_id, property_id),
  FOREIGN KEY (collection_id, row_id) REFERENCES collection_rows(collection_id, id) ON DELETE CASCADE,
  FOREIGN KEY (collection_id, property_id) REFERENCES collection_properties(collection_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_collections_workspace_updated ON collections(workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_collection_properties_order ON collection_properties(collection_id, position, id);
CREATE INDEX IF NOT EXISTS idx_collection_views_order ON collection_views(collection_id, position, id);
CREATE INDEX IF NOT EXISTS idx_collection_rows_order ON collection_rows(collection_id, position, id);
CREATE INDEX IF NOT EXISTS idx_collection_rows_page ON collection_rows(page_id);
CREATE INDEX IF NOT EXISTS idx_collection_values_property ON collection_values(collection_id, property_id, row_id);
