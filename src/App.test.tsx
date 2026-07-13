import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    acceptInvitation: vi.fn(),
    bootstrapOwner: vi.fn(),
    getSession: vi.fn(),
    getWorkspace: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    previewInvitation: vi.fn(),
  },
}));

vi.mock("./api", () => ({
  api: apiMock,
  ApiRequestError: class ApiRequestError extends Error {},
}));

import { App } from "./App";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("App invitation boot", () => {
  it("claims an invite token from the hash before session boot and clears the fragment", async () => {
    window.history.replaceState({}, "", "/invite#invite-token");
    apiMock.previewInvitation.mockResolvedValue({
      status: "valid",
      invitation: { valid: true, workspaceName: "Field Notes", role: "editor", expiresAt: 1_800_000_000 },
    });

    render(<App />);

    await waitFor(() => expect(apiMock.previewInvitation).toHaveBeenCalledWith("invite-token"));
    expect(window.location.pathname).toBe("/invite");
    expect(window.location.hash).toBe("");
    expect(await screen.findByRole("heading", { name: "Join Field Notes" })).toBeInTheDocument();
    expect(apiMock.getSession).not.toHaveBeenCalled();
  });

  it("shows an invalid invitation for a tokenless invite path", async () => {
    window.history.replaceState({}, "", "/invite");

    render(<App />);

    expect(await screen.findByRole("heading", { name: "This invitation could not be opened" })).toBeInTheDocument();
    expect(apiMock.previewInvitation).not.toHaveBeenCalled();
    expect(apiMock.getSession).not.toHaveBeenCalled();
  });
});
