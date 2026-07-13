import { useEffect, useMemo, useState } from "react";
import { Check, Copy, LoaderCircle, Mail, Trash2, UserMinus } from "lucide-react";
import "./collaboration.css";

export type MemberRole = "owner" | "editor" | "viewer";
export type InvitationRole = Exclude<MemberRole, "owner">;
export type InvitationExpiry = "1_day" | "7_days" | "30_days";
export type InvitationDelivery = "not_requested" | "not_configured" | "sent" | "failed";

export interface WorkspaceMember {
  id: string;
  displayName: string;
  username?: string | null;
  email?: string | null;
  role: MemberRole;
}

export interface WorkspaceInvitation {
  id: string;
  role: InvitationRole;
  email?: string | null;
  status: "pending" | "accepted" | "expired" | "revoked";
  expiresAt: string | null;
  acceptedAt?: string | null;
  delivery?: InvitationDelivery;
  url?: string | null;
}

export interface MemberSettingsData {
  members: WorkspaceMember[];
  invitations: WorkspaceInvitation[];
  emailConfigured?: boolean;
}

export interface MemberSettingsProps {
  currentMemberId: string;
  initialData?: MemberSettingsData;
  load?: () => Promise<MemberSettingsData>;
  createInvitation?: (input: { role: InvitationRole; expiry: InvitationExpiry; email?: string; sendEmail: boolean }) => Promise<WorkspaceInvitation>;
  revokeInvitation?: (invitationId: string) => Promise<void>;
  changeMemberRole?: (memberId: string, role: InvitationRole) => Promise<void>;
  removeMember?: (memberId: string) => Promise<void>;
}

const EMPTY_DATA: MemberSettingsData = { members: [], invitations: [], emailConfigured: false };

const expiryOptions: Array<{ value: InvitationExpiry; label: string }> = [
  { value: "1_day", label: "Expires in 1 day" },
  { value: "7_days", label: "Expires in 7 days" },
  { value: "30_days", label: "Expires in 30 days" },
];

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function memberIdentity(member: WorkspaceMember) {
  return member.username || member.email || "No username or email";
}

function invitationExpiry(invitation: WorkspaceInvitation) {
  if (!invitation.expiresAt) return "Expiry unavailable";
  const date = new Date(invitation.expiresAt);
  return Number.isNaN(date.getTime()) ? "Expiry unavailable" : `Expires ${date.toLocaleDateString()}`;
}

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textArea = document.createElement("textarea");
  textArea.value = value;
  textArea.style.position = "fixed";
  textArea.style.opacity = "0";
  document.body.append(textArea);
  textArea.select();
  document.execCommand("copy");
  textArea.remove();
}

export function MemberSettings({
  currentMemberId,
  initialData = EMPTY_DATA,
  load,
  createInvitation,
  revokeInvitation,
  changeMemberRole,
  removeMember,
}: MemberSettingsProps) {
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(Boolean(load));
  const [error, setError] = useState("");
  const [working, setWorking] = useState<string | null>(null);
  const [role, setRole] = useState<InvitationRole>("editor");
  const [expiry, setExpiry] = useState<InvitationExpiry>("7_days");
  const [email, setEmail] = useState("");
  const [sendEmail, setSendEmail] = useState(false);
  const [createdInvitation, setCreatedInvitation] = useState<WorkspaceInvitation | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!load) return;
    let active = true;
    void load().then((next) => {
      if (active) setData(next);
    }).catch((caught) => {
      if (active) setError(errorMessage(caught));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [load]);

  const currentMember = useMemo(() => data.members.find((member) => member.id === currentMemberId), [currentMemberId, data.members]);
  const isOwner = currentMember?.role === "owner";
  const canCreateInvites = isOwner && Boolean(createInvitation);

  const run = async (key: string, action: () => Promise<void>) => {
    setWorking(key);
    setError("");
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setWorking(null);
    }
  };

  const createLink = () => {
    if (!createInvitation || !isOwner) return;
    void run("create", async () => {
      const invitation = await createInvitation({ role, expiry, email: email.trim() || undefined, sendEmail: sendEmail && Boolean(email.trim()) });
      setData((current) => ({ ...current, invitations: [invitation, ...current.invitations] }));
      setCreatedInvitation(invitation);
      setCopied(false);
    });
  };

  const updateRole = (memberId: string, nextRole: InvitationRole) => {
    if (!changeMemberRole) return;
    void run(`role-${memberId}`, async () => {
      await changeMemberRole(memberId, nextRole);
      setData((current) => ({ ...current, members: current.members.map((member) => member.id === memberId ? { ...member, role: nextRole } : member) }));
    });
  };

  const remove = (member: WorkspaceMember) => {
    if (!removeMember || !window.confirm(`Remove ${member.displayName} from this workspace?`)) return;
    void run(`remove-${member.id}`, async () => {
      await removeMember(member.id);
      setData((current) => ({ ...current, members: current.members.filter((item) => item.id !== member.id) }));
    });
  };

  const revoke = (invitation: WorkspaceInvitation) => {
    if (!revokeInvitation || !window.confirm("Revoke this invitation link?")) return;
    void run(`revoke-${invitation.id}`, async () => {
      await revokeInvitation(invitation.id);
      setData((current) => ({ ...current, invitations: current.invitations.map((item) => item.id === invitation.id ? { ...item, status: "revoked" } : item) }));
      setCreatedInvitation((current) => current?.id === invitation.id ? { ...current, status: "revoked" } : current);
    });
  };

  if (loading) return <section className="member-settings" aria-busy="true"><div className="member-settings-state"><LoaderCircle className="member-settings-spin" size={18} />Loading members...</div></section>;

  return <section className="member-settings" aria-labelledby="member-settings-title">
    <header className="member-settings-header"><div><p className="member-settings-eyebrow">Workspace settings</p><h2 id="member-settings-title">Members</h2><p>People with access to this workspace.</p></div></header>
    {error ? <p className="member-settings-error" role="alert">{error}</p> : null}

    <section className="member-settings-section" aria-labelledby="workspace-members-heading">
      <div className="member-settings-section-heading"><div><h3 id="workspace-members-heading">Workspace members</h3><p>{currentMember ? `You are a ${currentMember.role}.` : "Your role is unavailable."}</p></div></div>
      {data.members.length === 0 ? <div className="member-settings-empty">No members found.</div> : <ul className="member-list">{data.members.map((member) => <li key={member.id} className="member-row">
        <div className="member-avatar" aria-hidden="true">{member.displayName.slice(0, 1).toUpperCase()}</div>
        <div className="member-details"><strong>{member.displayName}{member.id === currentMemberId ? " (you)" : ""}</strong><span>{memberIdentity(member)}</span></div>
        <div className="member-row-actions">
          {isOwner && member.role !== "owner" ? <label className="member-role-control"><span className="sr-only">Role for {member.displayName}</span><select value={member.role} disabled={working === `role-${member.id}`} onChange={(event) => updateRole(member.id, event.target.value as InvitationRole)}><option value="editor">Editor</option><option value="viewer">Viewer</option></select></label> : <span className="member-role-label">{member.role}</span>}
          {isOwner && member.role !== "owner" && removeMember ? <button type="button" className="member-icon-button member-danger" aria-label={`Remove ${member.displayName}`} title={`Remove ${member.displayName}`} disabled={working === `remove-${member.id}`} onClick={() => remove(member)}><UserMinus size={15} /></button> : null}
        </div>
      </li>)}</ul>}
    </section>

    {isOwner ? <section className="member-settings-section" aria-labelledby="invite-members-heading">
      <div className="member-settings-section-heading"><div><h3 id="invite-members-heading">Invite members</h3><p>Create a link for an editor or viewer. Email is optional.</p></div></div>
      <div className="invite-controls">
        <label><span>Role</span><select value={role} disabled={!canCreateInvites || working === "create"} onChange={(event) => setRole(event.target.value as InvitationRole)}><option value="editor">Editor</option><option value="viewer">Viewer</option></select></label>
        <label><span>Link expiry</span><select value={expiry} disabled={!canCreateInvites || working === "create"} onChange={(event) => setExpiry(event.target.value as InvitationExpiry)}>{expiryOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label className="invite-email-field"><span>Email <em>Optional</em></span><input type="email" aria-label="Invitation email" value={email} disabled={!canCreateInvites || working === "create"} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" autoComplete="email" /></label>
        <label className="invite-email-toggle"><input type="checkbox" checked={sendEmail} disabled={!canCreateInvites || !data.emailConfigured || !email.trim() || working === "create"} onChange={(event) => setSendEmail(event.target.checked)} /><span>Send email</span></label>
        <div className="invite-submit"><button type="button" className="member-primary-button" disabled={!canCreateInvites || working === "create"} onClick={createLink}>{working === "create" ? <LoaderCircle className="member-settings-spin" size={15} /> : null}Create link</button>{!createInvitation ? <p>Link creation is not configured.</p> : null}</div>
      </div>
      {!data.emailConfigured ? <p className="member-email-note"><Mail size={14} />Email delivery is not configured. You can still create and share invitation links.</p> : null}
      {createdInvitation?.url && createdInvitation.status === "pending" ? <div className="created-link" role="status"><div><strong>Invitation link ready</strong><span>{createdInvitation.email ? `For ${createdInvitation.email}` : "Share it with the person you are inviting."}</span><span>{createdInvitation.delivery === "sent" ? "Email sent." : createdInvitation.delivery === "failed" ? "Email could not be sent. Share the link instead." : createdInvitation.delivery === "not_configured" ? "Email delivery is not configured. Share the link instead." : "Email was not requested."}</span></div><button type="button" onClick={() => { void copyText(createdInvitation.url!).then(() => setCopied(true)).catch((caught) => setError(errorMessage(caught))); }}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? "Copied" : "Copy link"}</button></div> : null}
    </section> : null}

    <section className="member-settings-section" aria-labelledby="pending-invitations-heading">
      <div className="member-settings-section-heading"><div><h3 id="pending-invitations-heading">Pending invitations</h3><p>Invitation links that have not been accepted.</p></div></div>
      {data.invitations.filter((invitation) => invitation.status === "pending" && !invitation.acceptedAt && invitation.expiresAt !== null && new Date(invitation.expiresAt).getTime() > Date.now()).length === 0 ? <div className="member-settings-empty">No pending invitations.</div> : <ul className="invitation-list">{data.invitations.filter((invitation) => invitation.status === "pending" && !invitation.acceptedAt && invitation.expiresAt !== null && new Date(invitation.expiresAt).getTime() > Date.now()).map((invitation) => <li key={invitation.id} className="invitation-row"><div><strong>{invitation.email || "Link invitation"}</strong><span>{invitation.role} · {invitationExpiry(invitation)}</span></div><div className="invitation-actions"><span className="invitation-status">Pending</span>{isOwner && revokeInvitation ? <button type="button" className="member-icon-button member-danger" aria-label={`Revoke invitation for ${invitation.email || "link"}`} title="Revoke invitation" disabled={working === `revoke-${invitation.id}`} onClick={() => revoke(invitation)}><Trash2 size={15} /></button> : null}</div></li>)}</ul>}
    </section>
  </section>;
}
