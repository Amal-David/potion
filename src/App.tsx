import { useCallback, useEffect, useState } from "react";
import { AlertCircle, LoaderCircle } from "lucide-react";
import type { CurrentUser, WorkspaceState } from "../shared/contracts";
import { api, ApiRequestError } from "./api";
import { LoginScreen, OwnerBootstrapScreen } from "./AuthScreens";
import { InvitationFlow } from "./InvitationFlow";
import { Onboarding } from "./Onboarding";
import { Workspace } from "./Workspace";

type BootState = "loading" | "bootstrap" | "login" | "invite" | "onboarding" | "workspace" | "error";

function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Try again.";
}

function ProductMark() {
  return <span className="potion-mark" aria-hidden="true">P</span>;
}

function invitationTokenFromLocation(): string | null {
  if (window.location.pathname !== "/invite") return null;
  const token = window.location.hash.slice(1).trim();
  if (window.location.hash) {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  }
  return token;
}

export function App() {
  const [inviteToken] = useState(invitationTokenFromLocation);
  const [bootState, setBootState] = useState<BootState>(inviteToken !== null ? "invite" : "loading");
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [error, setError] = useState("");

  const loadWorkspace = useCallback(async (user: CurrentUser | null) => {
    const nextWorkspace = await api.getWorkspace();
    setCurrentUser(user);
    setWorkspace(nextWorkspace);
    setBootState(nextWorkspace.initialized ? "workspace" : "onboarding");
  }, []);

  useEffect(() => {
    if (inviteToken !== null) return;
    let active = true;
    void api.getSession().then(async (session) => {
      if (!active) return;
      if (session.bootstrapRequired) {
        setBootState("bootstrap");
        return;
      }
      if (!session.authenticated) {
        setBootState("login");
        return;
      }
      await loadWorkspace(session.user ?? null);
    }).catch((caught) => {
      if (!active) return;
      setError(errorMessage(caught));
      setBootState("error");
    });
    return () => { active = false; };
  }, [inviteToken, loadWorkspace]);

  const login = async (input: { identifier: string; password: string }) => {
    const session = await api.login(input);
    if (!session.authenticated) throw new Error("Login did not complete.");
    await loadWorkspace(session.user ?? null);
  };

  const bootstrap = async (input: { legacyPassphrase: string; username: string; displayName: string; email?: string; password: string }) => {
    const session = await api.bootstrapOwner(input);
    if (!session.authenticated) throw new Error("Owner account setup did not complete.");
    await loadWorkspace(session.user ?? null);
  };

  const acceptInvitation = async (token: string, input: { username: string; displayName: string; email?: string; password: string }) => {
    const accepted = await api.acceptInvitation({ token, ...input });
    if (!accepted.session.authenticated) throw new Error("Invitation acceptance did not create a session.");
    await loadWorkspace(accepted.session.user ?? null);
  };

  const logout = async () => {
    await api.logout();
    setCurrentUser(null);
    setWorkspace(null);
    setBootState("login");
  };

  if (bootState === "loading") {
    return <main className="loading-shell"><ProductMark /><LoaderCircle size={17} className="spin" /><span>Opening Potion...</span></main>;
  }
  if (bootState === "error") {
    return <main className="error-shell"><AlertCircle size={20} /><h1>Potion could not open</h1><p>{error}</p><button type="button" className="notion-primary" onClick={() => window.location.reload()}>Try again</button></main>;
  }
  if (bootState === "invite" && inviteToken !== null) {
    return <InvitationFlow
      token={inviteToken}
      onValidate={async (token) => {
        const result = await api.previewInvitation(token);
        return result.status === "valid"
          ? { status: "valid", invitation: { ...result.invitation, expiresAt: new Date(result.invitation.expiresAt * 1_000).toISOString() } }
          : result;
      }}
      onAccept={acceptInvitation}
    />;
  }
  if (bootState === "bootstrap") return <OwnerBootstrapScreen onBootstrap={bootstrap} />;
  if (bootState === "login") return <LoginScreen onLogin={login} />;
  if (bootState === "onboarding") {
    return <Onboarding onComplete={(nextWorkspace) => { setWorkspace(nextWorkspace); setBootState("workspace"); }} />;
  }
  if (!workspace || !currentUser) return null;
  return <Workspace workspace={workspace} currentUser={currentUser} onWorkspaceChange={setWorkspace} onLogout={logout} />;
}
