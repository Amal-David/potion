CREATE TABLE IF NOT EXISTS workspace_settings (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  name TEXT NOT NULL,
  use_case TEXT NOT NULL CHECK (use_case IN ('personal', 'work', 'school')),
  initialized INTEGER NOT NULL DEFAULT 1 CHECK (initialized IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
