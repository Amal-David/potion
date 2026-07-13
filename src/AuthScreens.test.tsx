import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoginScreen, OwnerBootstrapScreen } from "./AuthScreens";

afterEach(cleanup);

describe("LoginScreen", () => {
  it("submits the typed username or email and password", async () => {
    const onLogin = vi.fn().mockResolvedValue(undefined);
    render(<LoginScreen onLogin={onLogin} />);

    fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "amalia@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));

    await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ identifier: "amalia@example.com", password: "secret-password" }));
  });

  it("shows a callback error and restores the form", async () => {
    const onLogin = vi.fn().mockRejectedValue(new Error("Incorrect credentials."));
    render(<LoginScreen onLogin={onLogin} />);

    fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "amalia" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect credentials.");
    expect(screen.getByRole("button", { name: "Log in" })).toBeEnabled();
  });
});

describe("OwnerBootstrapScreen", () => {
  it("passes normalized owner account details and omits an empty email", async () => {
    const onBootstrap = vi.fn().mockResolvedValue(undefined);
    render(<OwnerBootstrapScreen onBootstrap={onBootstrap} />);

    fireEvent.change(screen.getByLabelText("Current owner passphrase"), { target: { value: "legacy" } });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "  owner  " } });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "  Workspace Owner " } });
    fireEvent.change(screen.getByLabelText("New account password"), { target: { value: "new-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Create owner account" }));

    await waitFor(() => expect(onBootstrap).toHaveBeenCalledWith({ legacyPassphrase: "legacy", username: "owner", displayName: "Workspace Owner", email: undefined, password: "new-password" }));
  });
});
