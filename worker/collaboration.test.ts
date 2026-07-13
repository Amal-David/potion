import { describe, expect, it, vi } from "vitest";
import {
  CollaborationError,
  DEFAULT_INVITATION_TTL_SECONDS,
  acceptInvitation,
  createInvitation,
  previewInvitation,
  removeMember,
  revokeInvitation,
} from "./collaboration";

function database(rows: Array<Record<string, unknown> | null> = [], changes = 1) {
  const statements: Array<{ query: string; values: unknown[] }> = [];
  let index = 0;
  const db = {
    prepare(query: string) {
      const statement = {
        query,
        values: [] as unknown[],
        bind(...values: unknown[]) { this.values = values; return this; },
        async first<T>() { return (rows[index++] ?? null) as T | null; },
        async all<T>() { return { results: [] as T[] }; },
        async run() { return { meta: { changes } }; },
      };
      statements.push(statement);
      return statement;
    },
    batch: vi.fn(async (batch) => batch.map(() => ({ meta: { changes } }))),
  };
  return { db, statements };
}

describe("collaboration helpers", () => {
  it("stores only a token hash and returns a raw invitation token once", async () => {
    const { db, statements } = database([{ role: "owner" }]);
    const invitation = await createInvitation(db, "owner-1", { role: "editor" });
    expect(invitation.token).toHaveLength(64);
    expect(invitation.expiresAt - Math.floor(Date.parse(invitation.createdAt) / 1_000)).toBeGreaterThanOrEqual(DEFAULT_INVITATION_TTL_SECONDS - 1);
    expect(statements[1].query).toContain("token_hash");
    expect(statements[1].values).not.toContain(invitation.token);
    expect(invitation.state).toBe("valid");
  });

  it("rejects unsupported roles and owner removal", async () => {
    const { db } = database([{ role: "owner" }, { role: "owner" }]);
    await expect(removeMember(db, "owner-1", "owner-2")).rejects.toMatchObject({ code: "owner_protected" } satisfies Partial<CollaborationError>);
    await expect(createInvitation(db, "owner-1", { role: "owner" as "editor" })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("deletes sessions and membership together when removing a member", async () => {
    const { db } = database([{ role: "owner" }, { role: "viewer" }]);
    await removeMember(db, "owner-1", "viewer-1");
    expect(db.batch).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ query: expect.stringContaining("DELETE FROM sessions") }),
      expect.objectContaining({ query: expect.stringContaining("DELETE FROM workspace_memberships") }),
    ]));
  });

  it("returns invitation preview state without returning the raw token", async () => {
    const now = Math.floor(Date.now() / 1_000);
    const { db } = database([{ id: "invite", role: "viewer", email: null, expires_at: now - 1, created_at: now - 2, revoked_at: null, accepted_at: null }]);
    const preview = await previewInvitation(db, "raw-token");
    expect(preview).toMatchObject({ id: "invite", state: "expired" });
    expect(preview).not.toHaveProperty("token");
  });

  it("reports an acceptance that wins a concurrent revocation race", async () => {
    const now = Math.floor(Date.now() / 1_000);
    const valid = { id: "invite", role: "viewer", email: null, expires_at: now + 60, created_at: new Date().toISOString(), revoked_at: null, accepted_at: null };
    const accepted = { ...valid, accepted_at: now };
    const { db } = database([{ role: "owner" }, valid, accepted], 0);
    await expect(revokeInvitation(db, "owner-1", "invite")).resolves.toMatchObject({ state: "accepted", acceptedAt: now });
  });

  it("accepts with a single D1 batch after uniqueness checks", async () => {
    const now = Math.floor(Date.now() / 1_000);
    const { db } = database([
      { id: "invite", role: "editor", email: null, expires_at: now + 60, created_at: now, revoked_at: null, accepted_at: null },
      null,
    ]);
    const result = await acceptInvitation(db, { token: "raw-token", userId: "user-1", username: "new_user", passwordHash: "hash" });
    expect(result.outcome).toBe("accepted");
    expect(db.batch).toHaveBeenCalledOnce();
    expect(db.batch.mock.calls[0][0]).toHaveLength(3);
  });
});
