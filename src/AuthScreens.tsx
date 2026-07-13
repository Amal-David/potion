import { useState } from "react";
import type { FormEvent } from "react";
import { AlertCircle, LoaderCircle } from "lucide-react";
import "./auth.css";

export type LoginCredentials = {
  identifier: string;
  password: string;
};

export type OwnerBootstrapInput = {
  legacyPassphrase: string;
  username: string;
  displayName: string;
  email?: string;
  password: string;
};

export type LoginScreenProps = {
  onLogin: (credentials: LoginCredentials) => Promise<void>;
};

export type OwnerBootstrapScreenProps = {
  onBootstrap: (input: OwnerBootstrapInput) => Promise<void>;
};

function messageFor(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function ProductMark() {
  return <span className="auth-mark" aria-hidden="true">P</span>;
}

function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth-shell">
      <div className="auth-wordmark"><ProductMark /><span>Potion</span></div>
      {children}
    </main>
  );
}

export function LoginScreen({ onLogin }: LoginScreenProps) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || !identifier.trim() || !password) return;

    setSubmitting(true);
    setError("");
    try {
      await onLogin({ identifier: identifier.trim(), password });
    } catch (caught) {
      setError(messageFor(caught, "Unable to log in. Try again."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <section className="auth-panel" aria-labelledby="login-title">
        <h1 id="login-title">Log in</h1>
        <p className="auth-intro">Use your Potion account to continue.</p>
        <form className="auth-form" onSubmit={submit}>
          <label htmlFor="login-identifier">Username or email</label>
          <input id="login-identifier" name="identifier" value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete="username" autoFocus required />
          <label htmlFor="login-password">Password</label>
          <input id="login-password" name="password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
          {error ? <p className="auth-error" role="alert"><AlertCircle size={15} />{error}</p> : null}
          <button className="auth-submit" type="submit" disabled={submitting || !identifier.trim() || !password}>
            {submitting ? <LoaderCircle className="spin" size={15} /> : null}
            {submitting ? "Logging in" : "Log in"}
          </button>
        </form>
      </section>
    </AuthShell>
  );
}

export function OwnerBootstrapScreen({ onBootstrap }: OwnerBootstrapScreenProps) {
  const [legacyPassphrase, setLegacyPassphrase] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || !legacyPassphrase || !username.trim() || !displayName.trim() || !password) return;

    setSubmitting(true);
    setError("");
    try {
      await onBootstrap({
        legacyPassphrase,
        username: username.trim(),
        displayName: displayName.trim(),
        email: email.trim() || undefined,
        password,
      });
    } catch (caught) {
      setError(messageFor(caught, "Your account could not be created. Try again."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <section className="auth-panel" aria-labelledby="bootstrap-title">
        <h1 id="bootstrap-title">Create the owner account</h1>
        <p className="auth-intro">Set the account used to manage this workspace.</p>
        <form className="auth-form" onSubmit={submit}>
          <label htmlFor="bootstrap-legacy-passphrase">Current owner passphrase</label>
          <input id="bootstrap-legacy-passphrase" name="legacyPassphrase" type="password" value={legacyPassphrase} onChange={(event) => setLegacyPassphrase(event.target.value)} autoComplete="current-password" autoFocus required />
          <label htmlFor="bootstrap-username">Username</label>
          <input id="bootstrap-username" name="username" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
          <label htmlFor="bootstrap-display-name">Display name</label>
          <input id="bootstrap-display-name" name="displayName" value={displayName} onChange={(event) => setDisplayName(event.target.value)} autoComplete="name" required />
          <label htmlFor="bootstrap-email">Email <span className="auth-optional">Optional</span></label>
          <input id="bootstrap-email" name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
          <label htmlFor="bootstrap-password">New account password</label>
          <input id="bootstrap-password" name="password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required />
          {error ? <p className="auth-error" role="alert"><AlertCircle size={15} />{error}</p> : null}
          <button className="auth-submit" type="submit" disabled={submitting || !legacyPassphrase || !username.trim() || !displayName.trim() || !password}>
            {submitting ? <LoaderCircle className="spin" size={15} /> : null}
            {submitting ? "Creating account" : "Create owner account"}
          </button>
        </form>
      </section>
    </AuthShell>
  );
}
