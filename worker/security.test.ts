import { describe, expect, it } from "vitest";
import {
  createInviteToken,
  encodePbkdf2Hash,
  hashAccountPassword,
  hashInviteToken,
  hashSessionToken,
  signSessionToken,
  validateAccountPassword,
  verifyAccountPassword,
  verifyConfiguredPassword,
  verifySignedSession,
} from "./security";

describe("worker authentication helpers", () => {
  it("verifies supported PBKDF2 hashes and rejects other passwords", async () => {
    const hash = await encodePbkdf2Hash("correct horse", new TextEncoder().encode("test-salt-123"), 10_000);
    const env = { OWNER_PASSWORD_HASH: hash };
    expect(await verifyConfiguredPassword(env, new Request("https://potion.example/api/session/login"), "correct horse")).toBe(true);
    expect(await verifyConfiguredPassword(env, new Request("https://potion.example/api/session/login"), "wrong horse")).toBe(false);
  });

  it("validates, hashes, and verifies bounded account passwords", async () => {
    expect(validateAccountPassword("too-short")).toMatchObject({ valid: false });
    expect(validateAccountPassword("a".repeat(513))).toMatchObject({ valid: false });
    expect(validateAccountPassword("a secure account password")).toEqual({ valid: true });

    const hash = await hashAccountPassword("a secure account password", 10_000);
    expect(await verifyAccountPassword("a secure account password", hash)).toBe(true);
    expect(await verifyAccountPassword("a different account password", hash)).toBe(false);
    expect(await verifyAccountPassword("a secure account password", "not-a-password-hash")).toBe(false);
  });

  it("creates opaque 32-byte invite tokens and hashes them", async () => {
    const token = await createInviteToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await hashInviteToken(token)).not.toBe(token);
  });

  it("keeps the plaintext development fallback local-only and signs sessions", async () => {
    const env = { OWNER_PASSWORD: "local-only", SESSION_SECRET: "a-test-session-secret" };
    expect(await verifyConfiguredPassword(env, new Request("http://localhost/api/session/login"), "local-only")).toBe(true);
    expect(await verifyConfiguredPassword(env, new Request("https://potion.example/api/session/login"), "local-only")).toBe(false);

    const token = "session-token";
    const signed = await signSessionToken(token, env.SESSION_SECRET);
    expect(await verifySignedSession(signed, env.SESSION_SECRET)).toBe(token);
    expect(await verifySignedSession(`${signed}x`, env.SESSION_SECRET)).toBeNull();
    expect(await hashSessionToken(token)).not.toBe(token);
  });
});
