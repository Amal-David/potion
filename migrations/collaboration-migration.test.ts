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

describe("collaboration migration", () => {
  let miniflare: Miniflare;
  let database: D1Database;

  beforeAll(async () => {
    miniflare = new Miniflare({
      modules: true,
      script: "export default { fetch() { return new Response('asset') } }",
      d1Databases: { DB: "potion-collaboration-migration-test" },
    });
    database = await miniflare.getD1Database("DB");

    for (const migrationPath of ["migrations/0001_potion.sql", "migrations/0002_workspace_settings.sql"]) {
      const migration = await readFile(migrationPath, "utf8");
      for (const statement of migrationStatements(migration)) await database.prepare(statement).run();
    }

    await database.prepare(
      "INSERT INTO pages(id, title, slug, position, created_at, updated_at) VALUES ('page-1', 'Preserved page', 'preserved-page', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    ).run();
    await database.prepare(
      "INSERT INTO workspace_settings(id, name, use_case, initialized, created_at, updated_at) VALUES (1, 'Potion', 'personal', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    ).run();
    await database.prepare(
      "INSERT INTO sessions(token_hash, expires_at, created_at, last_seen_at) VALUES ('legacy-token', 100, 1, 1)",
    ).run();

    const migration = await readFile("migrations/0003_collaboration.sql", "utf8");
    for (const statement of migrationStatements(migration)) await database.prepare(statement).run();
  });

  afterAll(async () => {
    await miniflare.dispose();
  });

  it("preserves pages and singleton settings while discarding anonymous sessions", async () => {
    expect(await database.prepare("SELECT title FROM pages WHERE id = 'page-1'").first()).toEqual({ title: "Preserved page" });
    expect(await database.prepare("SELECT name FROM workspace_settings WHERE id = 1").first()).toEqual({ name: "Potion" });
    expect(await database.prepare("SELECT count(*) AS count FROM sessions").first()).toEqual({ count: 0 });
  });

  it("enforces one owner, user-bound sessions, and hash-only invitations", async () => {
    for (const id of ["owner", "second-owner", "editor"]) {
      await database.prepare(
        "INSERT INTO users(id, username, username_key, display_name, password_hash, created_at, updated_at) VALUES (?1, ?2, ?2, ?2, 'pbkdf2$hash', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
      ).bind(id, id).run();
    }
    await database.prepare(
      "INSERT INTO workspace_memberships(id, user_id, role, created_at, updated_at) VALUES ('membership-owner', 'owner', 'owner', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    ).run();
    await expect(database.prepare(
      "INSERT INTO workspace_memberships(id, user_id, role, created_at, updated_at) VALUES ('membership-second-owner', 'second-owner', 'owner', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    ).run()).rejects.toThrow();
    await expect(database.prepare(
      "INSERT INTO sessions(token_hash, expires_at, created_at, last_seen_at) VALUES ('anonymous-token', 100, 1, 1)",
    ).run()).rejects.toThrow();
    await database.prepare(
      "INSERT INTO sessions(token_hash, user_id, expires_at, created_at, last_seen_at) VALUES ('user-token', 'owner', 100, 1, 1)",
    ).run();
    await database.prepare(
      "INSERT INTO workspace_invitations(id, token_hash, role, created_by_user_id, expires_at, created_at, updated_at) VALUES ('invite-1', 'hashed-token', 'editor', 'owner', 100, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    ).run();

    expect(await database.prepare("SELECT token_hash, delivery_status FROM workspace_invitations WHERE id = 'invite-1'").first()).toEqual({
      token_hash: "hashed-token",
      delivery_status: "not_requested",
    });
    const columns = await database.prepare("PRAGMA table_info('workspace_invitations')").all<{ name: string }>();
    expect(columns.results.map((column) => column.name)).not.toContain("token");
  });
});
