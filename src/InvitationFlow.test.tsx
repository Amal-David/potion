import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InvitationFlow } from "./InvitationFlow";

const validInvitation = { status: "valid" as const, invitation: { workspaceName: "Field Notes", role: "editor" as const, expiresAt: "2026-08-01T00:00:00.000Z" } };

afterEach(cleanup);

describe("InvitationFlow", () => {
  it("renders a valid invitation and accepts a new account", async () => {
    const onValidate = vi.fn().mockResolvedValue(validInvitation);
    const onAccept = vi.fn().mockResolvedValue(undefined);
    render(<InvitationFlow token="invite-token" onValidate={onValidate} onAccept={onAccept} />);

    expect(await screen.findByRole("heading", { name: "Join Field Notes" })).toBeInTheDocument();
    expect(screen.getByText("editor")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "  amalia  " } });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "  Amalia  " } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "new-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Join workspace" }));

    await waitFor(() => expect(onAccept).toHaveBeenCalledWith("invite-token", { username: "amalia", displayName: "Amalia", email: undefined, password: "new-password" }));
    expect(await screen.findByRole("heading", { name: "You are in" })).toBeInTheDocument();
  });

  it.each(["expired", "revoked", "used"] as const)("renders the %s state", async (status) => {
    render(<InvitationFlow token="invite-token" onValidate={vi.fn().mockResolvedValue({ status })} onAccept={vi.fn()} />);

    expect(await screen.findByRole("heading")).toHaveTextContent(status === "expired" ? "expired" : status === "revoked" ? "no longer available" : "already been used");
  });

  it("renders an invalid state without calling the API when the token is missing", async () => {
    const onValidate = vi.fn();
    render(<InvitationFlow token="" onValidate={onValidate} onAccept={vi.fn()} />);

    expect(await screen.findByRole("heading", { name: "This invitation could not be opened" })).toBeInTheDocument();
    expect(onValidate).not.toHaveBeenCalled();
  });

  it("switches to the server's state when an invite changes during acceptance", async () => {
    const revoked = Object.assign(new Error("This invitation cannot be accepted"), { code: "revoked" });
    render(<InvitationFlow token="invite-token" onValidate={vi.fn().mockResolvedValue(validInvitation)} onAccept={vi.fn().mockRejectedValue(revoked)} />);

    await screen.findByRole("heading", { name: "Join Field Notes" });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "amalia" } });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Amalia" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "new-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Join workspace" }));

    expect(await screen.findByRole("heading", { name: "This invitation is no longer available" })).toBeInTheDocument();
  });

  it("renders an error when validation fails", async () => {
    render(<InvitationFlow token="invite-token" onValidate={vi.fn().mockRejectedValue(new Error("Network unavailable."))} onAccept={vi.fn()} />);

    expect(await screen.findByRole("heading", { name: "This invitation could not be opened" })).toBeInTheDocument();
    expect(screen.getByText("Network unavailable.")).toBeInTheDocument();
  });
});
