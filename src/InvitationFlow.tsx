import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { AlertCircle, Check, LoaderCircle } from "lucide-react";
import "./auth.css";

export type InvitationRole = "owner" | "editor" | "viewer";

export type InvitationSummary = {
  workspaceName: string;
  role: InvitationRole;
  expiresAt: string;
};

export type InvitationLookup =
  | { status: "valid"; invitation: InvitationSummary }
  | { status: "expired" }
  | { status: "revoked" }
  | { status: "used" }
  | { status: "invalid" };

export type InvitationAcceptance = {
  username: string;
  displayName: string;
  email?: string;
  password: string;
};

export type InvitationFlowProps = {
  token: string;
  onValidate: (token: string) => Promise<InvitationLookup>;
  onAccept: (token: string, input: InvitationAcceptance) => Promise<void>;
};

type ViewState = InvitationLookup["status"] | "loading" | "error" | "accepted";

function formatExpiry(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function stateCopy(state: Exclude<ViewState, "loading" | "valid" | "accepted">) {
  switch (state) {
    case "expired": return ["This invitation has expired", "Ask a workspace owner for a new invitation."];
    case "revoked": return ["This invitation is no longer available", "Ask a workspace owner for a new invitation."];
    case "used": return ["This invitation has already been used", "Ask a workspace owner for another invitation if you still need access."];
    default: return ["This invitation could not be opened", "Check the link and try again."];
  }
}

export function InvitationFlow({ token, onValidate, onAccept }: InvitationFlowProps) {
  const [state, setState] = useState<ViewState>("loading");
  const [invitation, setInvitation] = useState<InvitationSummary | null>(null);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (!token) {
      setState("invalid");
      setInvitation(null);
      setError("");
      return () => { active = false; };
    }
    setState("loading");
    setInvitation(null);
    setError("");
    void onValidate(token).then((result) => {
      if (!active) return;
      setState(result.status);
      if (result.status === "valid") setInvitation(result.invitation);
    }).catch((caught: unknown) => {
      if (!active) return;
      setError(caught instanceof Error && caught.message ? caught.message : "Check the link and try again.");
      setState("error");
    });
    return () => { active = false; };
  }, [token, onValidate]);

  const accept = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || !username.trim() || !displayName.trim() || !password) return;

    setSubmitting(true);
    setError("");
    try {
      await onAccept(token, { username: username.trim(), displayName: displayName.trim(), email: email.trim() || undefined, password });
      setState("accepted");
    } catch (caught) {
      const code = typeof caught === "object" && caught !== null && "code" in caught ? String(caught.code) : "";
      if (code === "expired" || code === "revoked" || code === "accepted" || code === "used") {
        setState(code === "accepted" ? "used" : code);
        setInvitation(null);
        return;
      }
      setError(caught instanceof Error && caught.message ? caught.message : "Could not accept this invitation. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (state === "loading") {
    return <main className="invitation-shell"><section className="invitation-panel invitation-status" aria-live="polite"><LoaderCircle className="spin" size={18} /><p>Checking invitation</p></section></main>;
  }

  if (state === "accepted") {
    return <main className="invitation-shell"><section className="invitation-panel invitation-status" aria-labelledby="accepted-title"><span className="status-icon"><Check size={18} /></span><h1 id="accepted-title">You are in</h1><p>Your account now has access to {invitation?.workspaceName ?? "the workspace"}.</p></section></main>;
  }

  if (state !== "valid" || !invitation) {
    const unavailableState = state === "valid" ? "error" : state;
    const [title, detail] = stateCopy(unavailableState);
    return <main className="invitation-shell"><section className="invitation-panel invitation-status" aria-labelledby="invitation-status-title"><span className="status-icon"><AlertCircle size={18} /></span><h1 id="invitation-status-title">{title}</h1><p>{error || detail}</p></section></main>;
  }

  return (
    <main className="invitation-shell">
      <section className="invitation-panel" aria-labelledby="invitation-title">
        <p className="auth-kicker">Workspace invitation</p>
        <h1 id="invitation-title">Join {invitation.workspaceName}</h1>
        <dl className="invitation-details">
          <div><dt>Role</dt><dd>{invitation.role}</dd></div>
          <div><dt>Expires</dt><dd>{formatExpiry(invitation.expiresAt)}</dd></div>
        </dl>
        <form className="auth-form" onSubmit={accept}>
          <label htmlFor="invite-username">Username</label>
          <input id="invite-username" name="username" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" autoFocus required />
          <label htmlFor="invite-display-name">Display name</label>
          <input id="invite-display-name" name="displayName" value={displayName} onChange={(event) => setDisplayName(event.target.value)} autoComplete="name" required />
          <label htmlFor="invite-email">Email <span className="auth-optional">Optional</span></label>
          <input id="invite-email" name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
          <label htmlFor="invite-password">Password</label>
          <input id="invite-password" name="password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required />
          {error ? <p className="auth-error" role="alert"><AlertCircle size={15} />{error}</p> : null}
          <button className="auth-submit" type="submit" disabled={submitting || !username.trim() || !displayName.trim() || !password}>
            {submitting ? <LoaderCircle className="spin" size={15} /> : null}
            {submitting ? "Joining workspace" : "Join workspace"}
          </button>
        </form>
      </section>
    </main>
  );
}
