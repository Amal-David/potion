import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { AlertCircle, LoaderCircle } from "lucide-react";
import type { WorkspaceState } from "../shared/contracts";
import { api, ApiRequestError } from "./api";
import { Onboarding } from "./Onboarding";
import { Workspace } from "./Workspace";

type BootState = "loading" | "login" | "onboarding" | "workspace" | "error";

function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Try again.";
}

function ProductMark() {
  return <span className="quill-mark" aria-hidden="true">Q</span>;
}

function LoginScreen({ onLogin }: { onLogin: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!password || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await onLogin(password);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="login-shell">
      <div className="login-wordmark"><ProductMark /><span>Quillflare</span></div>
      <section className="login-panel" aria-labelledby="login-title">
        <h1 id="login-title">Log in to your workspace</h1>
        <p>Enter the owner passphrase for this private workspace.</p>
        <form className="login-form" onSubmit={submit}>
          <label htmlFor="password">Passphrase</label>
          <input id="password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" autoFocus required />
          {error ? <p className="form-error" role="alert"><AlertCircle size={14} />{error}</p> : null}
          <button className="notion-primary login-button" type="submit" disabled={!password || submitting}>
            {submitting ? <LoaderCircle size={15} className="spin" /> : null}
            {submitting ? "Logging in..." : "Continue"}
          </button>
        </form>
      </section>
      <p className="login-footnote">Your content stays in your Cloudflare account.</p>
    </main>
  );
}

export function App() {
  const [bootState, setBootState] = useState<BootState>("loading");
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [error, setError] = useState("");

  const loadWorkspace = useCallback(async () => {
    const nextWorkspace = await api.getWorkspace();
    setWorkspace(nextWorkspace);
    setBootState(nextWorkspace.initialized ? "workspace" : "onboarding");
  }, []);

  useEffect(() => {
    let active = true;
    void api.getSession().then(async (session) => {
      if (!active) return;
      if (!session.authenticated) {
        setBootState("login");
        return;
      }
      await loadWorkspace();
    }).catch((caught) => {
      if (!active) return;
      setError(errorMessage(caught));
      setBootState("error");
    });
    return () => { active = false; };
  }, [loadWorkspace]);

  const login = async (password: string) => {
    const session = await api.login(password);
    if (!session.authenticated) throw new Error("Login did not complete.");
    await loadWorkspace();
  };

  const logout = async () => {
    await api.logout();
    setWorkspace(null);
    setBootState("login");
  };

  if (bootState === "loading") {
    return <main className="loading-shell"><ProductMark /><LoaderCircle size={17} className="spin" /><span>Opening Quillflare...</span></main>;
  }
  if (bootState === "error") {
    return <main className="error-shell"><AlertCircle size={20} /><h1>Quillflare could not open</h1><p>{error}</p><button type="button" className="notion-primary" onClick={() => window.location.reload()}>Try again</button></main>;
  }
  if (bootState === "login") return <LoginScreen onLogin={login} />;
  if (bootState === "onboarding") {
    return <Onboarding onComplete={(nextWorkspace) => { setWorkspace(nextWorkspace); setBootState("workspace"); }} />;
  }
  if (!workspace) return null;
  return <Workspace workspace={workspace} onWorkspaceChange={setWorkspace} onLogout={logout} />;
}
