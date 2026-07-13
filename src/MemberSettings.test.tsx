import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberSettings, type MemberSettingsData } from "./MemberSettings";

const data: MemberSettingsData = {
  emailConfigured: false,
  members: [
    { id: "owner", displayName: "Ada Lovelace", email: "ada@example.com", role: "owner" },
    { id: "editor", displayName: "Grace Hopper", username: "grace", role: "editor" },
  ],
  invitations: [{ id: "invite-1", role: "viewer", email: "pending@example.com", status: "pending", expiresAt: "2026-08-01T00:00:00.000Z" }],
};

describe("MemberSettings", () => {
  afterEach(cleanup);

  it("lets an owner change a member role and remove a non-owner after confirmation", async () => {
    const changeMemberRole = vi.fn().mockResolvedValue(undefined);
    const removeMember = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<MemberSettings currentMemberId="owner" initialData={data} changeMemberRole={changeMemberRole} removeMember={removeMember} />);

    fireEvent.change(screen.getByLabelText("Role for Grace Hopper"), { target: { value: "viewer" } });
    await waitFor(() => expect(changeMemberRole).toHaveBeenCalledWith("editor", "viewer"));

    fireEvent.click(screen.getByRole("button", { name: "Remove Grace Hopper" }));
    await waitFor(() => expect(removeMember).toHaveBeenCalledWith("editor"));
    expect(screen.queryByText("Grace Hopper")).not.toBeInTheDocument();
  });

  it("creates a shareable invitation when email delivery is not configured", async () => {
    const createInvitation = vi.fn().mockResolvedValue({
      id: "invite-2",
      role: "editor",
      email: "new@example.com",
      status: "pending",
      expiresAt: null,
      url: "https://potion.test/invite/invite-2",
    });

    render(<MemberSettings currentMemberId="owner" initialData={data} createInvitation={createInvitation} />);

    fireEvent.change(screen.getByLabelText("Invitation email"), { target: { value: "new@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));

    await waitFor(() => expect(createInvitation).toHaveBeenCalledWith({ role: "editor", expiry: "7_days", email: "new@example.com", sendEmail: false }));
    expect(screen.getByText("Email delivery is not configured. You can still create and share invitation links.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
    expect(screen.getByText("For new@example.com")).toBeInTheDocument();
  });

  it("offers only supported expiration windows and keeps email link-first", async () => {
    const createInvitation = vi.fn().mockResolvedValue({
      id: "invite-2",
      role: "editor",
      email: "new@example.com",
      status: "pending",
      expiresAt: "2026-08-01T00:00:00.000Z",
      delivery: "failed",
      url: "https://potion.test/invite/invite-2",
    });

    render(<MemberSettings currentMemberId="owner" initialData={{ ...data, emailConfigured: true }} createInvitation={createInvitation} />);

    expect(screen.queryByRole("option", { name: "No expiry" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Invitation email"), { target: { value: "new@example.com" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Send email" }));
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));

    await waitFor(() => expect(createInvitation).toHaveBeenCalledWith({ role: "editor", expiry: "7_days", email: "new@example.com", sendEmail: true }));
    expect(screen.getByText("Email could not be sent. Share the link instead.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
  });

  it("does not show accepted invitations as pending", () => {
    render(<MemberSettings currentMemberId="owner" initialData={{ ...data, invitations: [
      { id: "accepted", role: "viewer", email: "accepted@example.com", status: "accepted", acceptedAt: "2026-07-01T00:00:00.000Z", expiresAt: "2026-08-01T00:00:00.000Z" },
      { id: "expired", role: "viewer", email: "expired@example.com", status: "pending", expiresAt: "2020-01-01T00:00:00.000Z" },
    ] }} />);

    expect(screen.getByText("No pending invitations.")).toBeInTheDocument();
    expect(screen.queryByText("accepted@example.com")).not.toBeInTheDocument();
    expect(screen.queryByText("expired@example.com")).not.toBeInTheDocument();
  });

  it("shows a viewer their role and members without management controls", () => {
    render(<MemberSettings currentMemberId="editor" initialData={data} createInvitation={vi.fn()} revokeInvitation={vi.fn()} changeMemberRole={vi.fn()} removeMember={vi.fn()} />);

    expect(screen.getByText("You are a editor.")).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create link" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove Grace Hopper" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke invitation for pending@example.com" })).not.toBeInTheDocument();
  });
});
