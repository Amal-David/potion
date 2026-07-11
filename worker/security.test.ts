import { describe, expect, it } from "vitest";
import { encodePbkdf2Hash, hashSessionToken, signSessionToken, verifyConfiguredPassword, verifySignedSession } from "./security";

describe("worker authentication helpers", () => {
  it("verifies supported PBKDF2 hashes and rejects other passwords", async () => {
    const hash = await encodePbkdf2Hash("correct horse", new TextEncoder().encode("test-salt-123"), 10_000);
    const env = { OWNER_PASSWORD_HASH: hash };
    expect(await verifyConfiguredPassword(env, new Request("https://quillflare.example/api/session/login"), "correct horse")).toBe(true);
    expect(await verifyConfiguredPassword(env, new Request("https://quillflare.example/api/session/login"), "wrong horse")).toBe(false);
  });

  it("keeps the plaintext development fallback local-only and signs sessions", async () => {
    const env = { OWNER_PASSWORD: "local-only", SESSION_SECRET: "a-test-session-secret" };
    expect(await verifyConfiguredPassword(env, new Request("http://localhost/api/session/login"), "local-only")).toBe(true);
    expect(await verifyConfiguredPassword(env, new Request("https://quillflare.example/api/session/login"), "local-only")).toBe(false);

    const token = "session-token";
    const signed = await signSessionToken(token, env.SESSION_SECRET);
    expect(await verifySignedSession(signed, env.SESSION_SECRET)).toBe(token);
    expect(await verifySignedSession(`${signed}x`, env.SESSION_SECRET)).toBeNull();
    expect(await hashSessionToken(token)).not.toBe(token);
  });
});
