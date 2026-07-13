// @vitest-environment node

import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

function migrationStatements(source: string): string[] {
  const statements: string[] = [];
  let current = "";
  let insideTrigger = false;

  for (const line of source.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("--")) continue;
    if (/^CREATE TRIGGER\b/i.test(trimmed)) insideTrigger = true;
    current += `${line}\n`;
    if ((insideTrigger && /^END;$/i.test(trimmed)) || (!insideTrigger && trimmed.endsWith(";"))) {
      statements.push(current.trim());
      current = "";
      insideTrigger = false;
    }
  }
  return statements;
}

async function applyMigration(database: D1Database, path: string): Promise<void> {
  const migration = await readFile(path, "utf8");
  for (const statement of migrationStatements(migration)) await database.prepare(statement).run();
}

describe("collections migration", () => {
  let miniflare: Miniflare;
  let database: D1Database;

  beforeAll(async () => {
    miniflare = new Miniflare({
      modules: true,
      script: "export default { fetch() { return new Response('asset') } }",
      d1Databases: { DB: "potion-collections-migration-test" },
    });
    database = await miniflare.getD1Database("DB");

    for (const path of [
      "migrations/0001_potion.sql",
      "migrations/0002_workspace_settings.sql",
      "migrations/0003_collaboration.sql",
    ]) await applyMigration(database, path);

    await database.prepare(
      "INSERT INTO users(id, username, username_key, display_name, password_hash, created_at, updated_at) VALUES ('owner', 'owner', 'owner', 'Owner', 'pbkdf2$hash', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    ).run();
    await database.prepare(
      "INSERT INTO pages(id, title, slug, position, created_at, updated_at) VALUES ('existing-page', 'Existing page', 'existing-page', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    ).run();

    await applyMigration(database, "migrations/0004_collections.sql");
  });

  afterAll(async () => {
    await miniflare.dispose();
  });

  it("preserves existing pages while adding collection tables", async () => {
    expect(await database.prepare("SELECT title FROM pages WHERE id = 'existing-page'").first()).toEqual({ title: "Existing page" });
    const tables = await database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'collection%' ORDER BY name",
    ).all<{ name: string }>();
    expect(tables.results.map((table) => table.name)).toEqual([
      "collection_properties",
      "collection_rows",
      "collection_values",
      "collection_views",
      "collections",
    ]);
  });

  it("enforces supported property types and cross-collection value integrity", async () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    await database.prepare(
      "INSERT INTO collections(id, name, created_by_user_id, created_at, updated_at) VALUES ('one', 'One', 'owner', ?1, ?1), ('two', 'Two', 'owner', ?1, ?1)",
    ).bind(createdAt).run();
    await database.prepare(
      "INSERT INTO collection_properties(id, collection_id, name, type, options_json, created_at, updated_at) VALUES ('status-one', 'one', 'Status', 'select', '[{\"id\":\"todo\",\"name\":\"Todo\"}]', ?1, ?1), ('status-two', 'two', 'Status', 'select', '[]', ?1, ?1)",
    ).bind(createdAt).run();
    await database.prepare(
      "INSERT INTO collection_rows(id, collection_id, page_id, created_at, updated_at) VALUES ('row-one', 'one', 'existing-page', ?1, ?1)",
    ).bind(createdAt).run();
    await database.prepare(
      "INSERT INTO collection_values(collection_id, row_id, property_id, value_json, updated_at) VALUES ('one', 'row-one', 'status-one', '\"todo\"', ?1)",
    ).bind(createdAt).run();

    await expect(database.prepare(
      "INSERT INTO collection_values(collection_id, row_id, property_id, value_json, updated_at) VALUES ('one', 'row-one', 'status-two', '\"todo\"', ?1)",
    ).bind(createdAt).run()).rejects.toThrow();
    await expect(database.prepare(
      "INSERT INTO collection_properties(id, collection_id, name, type, created_at, updated_at) VALUES ('bad', 'one', 'Bad', 'formula', ?1, ?1)",
    ).bind(createdAt).run()).rejects.toThrow();
  });
});
