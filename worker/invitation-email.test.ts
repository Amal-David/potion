import { describe, expect, it, vi } from "vitest";
import { deliverInvitationEmail, isInvitationEmailConfigured } from "./invitation-email";

const request = {
  to: "friend@example.com",
  inviteUrl: "https://potion.example/invite#secret-token",
  workspaceName: "Potion",
  role: "editor" as const,
  expiresAt: 1_800_000_000,
};

describe("invitation email delivery", () => {
  it("reports optional email honestly without a provider", async () => {
    const fetcher = vi.fn();
    await expect(deliverInvitationEmail({}, request, fetcher)).resolves.toBe("not_configured");
    await expect(deliverInvitationEmail({}, { ...request, to: undefined }, fetcher)).resolves.toBe("not_requested");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("only reports capability for complete safe provider configuration", () => {
    expect(isInvitationEmailConfigured({ EMAIL_PROVIDER: "usesend", EMAIL_API_URL: "https://email.example/send", EMAIL_API_KEY: "key", EMAIL_FROM: "team@potion.example" })).toBe(true);
    expect(isInvitationEmailConfigured({ EMAIL_PROVIDER: "usesend", EMAIL_API_URL: "https://127.0.0.1/send", EMAIL_API_KEY: "key", EMAIL_FROM: "team@potion.example" })).toBe(false);
    expect(isInvitationEmailConfigured({ EMAIL_PROVIDER: "usesend", EMAIL_API_URL: "https://[::1]/send", EMAIL_API_KEY: "key", EMAIL_FROM: "team@potion.example" })).toBe(false);
    expect(isInvitationEmailConfigured({ EMAIL_PROVIDER: "usesend", EMAIL_API_URL: "https://[fd00::1]/send", EMAIL_API_KEY: "key", EMAIL_FROM: "team@potion.example" })).toBe(false);
    expect(isInvitationEmailConfigured({ EMAIL_PROVIDER: "usesend", EMAIL_API_URL: "https://email.example/send", EMAIL_API_KEY: "", EMAIL_FROM: "team@potion.example" })).toBe(false);
  });

  it("delivers a generic useSend-style JSON request", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true });
    const result = await deliverInvitationEmail({ EMAIL_PROVIDER: "usesend", EMAIL_API_URL: "https://email.example/send", EMAIL_API_KEY: "key", EMAIL_FROM: "Potion <team@potion.example>" }, request, fetcher);
    expect(result).toBe("sent");
    expect(fetcher).toHaveBeenCalledWith("https://email.example/send", expect.objectContaining({ method: "POST" }));
    expect(fetcher.mock.calls[0][1].body).toContain(request.inviteUrl);
  });

  it("does not throw or expose provider failures", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("network down"));
    await expect(deliverInvitationEmail({ EMAIL_PROVIDER: "usesend", EMAIL_API_URL: "https://email.example/send", EMAIL_API_KEY: "key", EMAIL_FROM: "team@potion.example" }, request, fetcher)).resolves.toBe("failed");
  });

  it("refuses local or insecure configured endpoints before attaching credentials", async () => {
    const fetcher = vi.fn();
    const base = { EMAIL_PROVIDER: "http", EMAIL_API_KEY: "key", EMAIL_FROM: "team@potion.example" };
    await expect(deliverInvitationEmail({ ...base, EMAIL_API_URL: "http://email.example/send" }, request, fetcher)).resolves.toBe("not_configured");
    await expect(deliverInvitationEmail({ ...base, EMAIL_API_URL: "https://127.0.0.1/send" }, request, fetcher)).resolves.toBe("not_configured");
    await expect(deliverInvitationEmail({ ...base, EMAIL_API_URL: "https://[::1]/send" }, request, fetcher)).resolves.toBe("not_configured");
    expect(fetcher).not.toHaveBeenCalled();
  });
});
