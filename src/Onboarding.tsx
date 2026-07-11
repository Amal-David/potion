import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, ArrowRight, GraduationCap, LoaderCircle, UserRound, UsersRound } from "lucide-react";
import type { BlockDocument, WorkspaceState, WorkspaceUseCase } from "../shared/contracts";
import { api } from "./api";

const STARTER_DOCUMENT: BlockDocument = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "This is your private workspace. Start typing, or press / for commands." }] },
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "A few things to try" }] },
    { type: "taskList", content: [
      { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Create a page from the sidebar" }] }] },
      { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Type / to insert a block" }] }] },
      { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Share a page when it is ready" }] }] },
    ] },
  ],
};

const USE_CASES: Array<{ value: WorkspaceUseCase; title: string; detail: string; icon: typeof UserRound }> = [
  { value: "personal", title: "For myself", detail: "Write, plan, and organize personal work.", icon: UserRound },
  { value: "work", title: "With my team", detail: "Build a shared home for projects and knowledge.", icon: UsersRound },
  { value: "school", title: "For school", detail: "Keep notes, assignments, and research together.", icon: GraduationCap },
];

export function Onboarding({ onComplete }: { onComplete: (workspace: WorkspaceState) => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [useCase, setUseCase] = useState<WorkspaceUseCase | null>(null);
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const finish = async (event: FormEvent) => {
    event.preventDefault();
    if (!useCase || !name.trim() || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const workspace = await api.setupWorkspace({ name: name.trim(), useCase });
      const pages = await api.listPages();
      if (pages.length === 0) {
        await api.createPage({ title: "Getting started", parentId: null, document: STARTER_DOCUMENT });
      }
      onComplete(workspace);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Setup could not be completed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="onboarding-shell">
      <header className="onboarding-header">
        <div className="product-wordmark"><span className="quill-mark">Q</span><span>Quillflare</span></div>
        <div className="onboarding-progress" aria-label={`Step ${step} of 2`}><span className="is-active" /><span className={step === 2 ? "is-active" : ""} /></div>
      </header>

      <section className="onboarding-stage" aria-labelledby="onboarding-title">
        {step === 1 ? (
          <>
            <p className="onboarding-kicker">Set up your workspace</p>
            <h1 id="onboarding-title">How are you planning to use Quillflare?</h1>
            <p className="onboarding-subtitle">This helps us prepare a useful starting point.</p>
            <div className="use-case-list">
              {USE_CASES.map(({ value, title, detail, icon: Icon }) => (
                <button key={value} type="button" aria-pressed={useCase === value} className={`use-case-option${useCase === value ? " is-selected" : ""}`} onClick={() => setUseCase(value)}>
                  <span className="use-case-icon"><Icon size={20} /></span>
                  <span><strong>{title}</strong><small>{detail}</small></span>
                  <span className="selection-radio" aria-hidden="true" />
                </button>
              ))}
            </div>
            <button type="button" className="notion-primary onboarding-next" disabled={!useCase} onClick={() => setStep(2)}>Continue <ArrowRight size={15} /></button>
          </>
        ) : (
          <form onSubmit={finish}>
            <button type="button" className="onboarding-back" onClick={() => setStep(1)}><ArrowLeft size={15} /> Back</button>
            <p className="onboarding-kicker">One last thing</p>
            <h1 id="onboarding-title">Give your workspace a name</h1>
            <p className="onboarding-subtitle">You can change this later in Settings.</p>
            <label className="workspace-name-field">
              <span>Workspace name</span>
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Acme, Personal, Studio..." maxLength={80} autoFocus />
            </label>
            <div className="workspace-preview"><span className="workspace-avatar">{name.trim().charAt(0).toUpperCase() || "Q"}</span><span>{name.trim() || "Your workspace"}</span></div>
            {error && <p className="onboarding-error" role="alert">{error}</p>}
            <button className="notion-primary onboarding-next" type="submit" disabled={!name.trim() || submitting}>{submitting ? <LoaderCircle size={15} className="spin" /> : null}{submitting ? "Creating workspace" : "Create workspace"}</button>
          </form>
        )}
      </section>
    </main>
  );
}
