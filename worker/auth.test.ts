import { describe, expect, it } from "vitest";
import { canonicalAccountIdentifier, verifyLegacyBootstrapPassword } from "./auth";
import { encodePbkdf2Hash } from "./security";

describe("account authentication validation", () => {
  it("canonicalizes bounded username and email identifiers", () => {
    expect(canonicalAccountIdentifier("  Ada.Lovelace ")).toBe("ada.lovelace");
    expect(canonicalAccountIdentifier("PERSON@EXAMPLE.COM")).toBe("person@example.com");
    expect(canonicalAccountIdentifier(" ")).toBeNull();
    expect(canonicalAccountIdentifier("x".repeat(255))).toBeNull();
  });

  it("prefers a configured bootstrap hash while accepting legacy PBKDF2 passphrases", async () => {
    const bootstrapHash = await encodePbkdf2Hash("old pass", new TextEncoder().encode("bootstrap-salt"), 10_000);
    const env = { BOOTSTRAP_PASSWORD_HASH: bootstrapHash, OWNER_PASSWORD: "ignored-owner-password" };
    const request = new Request("https://potion.example/api/session/login");
    expect(await verifyLegacyBootstrapPassword(env, request, "old pass")).toBe(true);
    expect(await verifyLegacyBootstrapPassword(env, request, "ignored-owner-password")).toBe(false);
  });
});
