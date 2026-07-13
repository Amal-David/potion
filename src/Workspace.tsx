import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  Archive,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  Database,
  Download,
  FileText,
  Home,
  LayoutTemplate,
  LoaderCircle,
  LogOut,
  Menu,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Star,
  Trash2,
  X,
} from "lucide-react";
import type { BlockDocument, CollectionDetail, CollectionSummary, CurrentUser, PageDetail, PageSummary, WorkspaceState } from "../shared/contracts";
import { EMPTY_DOCUMENT } from "../shared/contracts";
import { api, ApiRequestError } from "./api";
import { CollectionSurface } from "./Collections";
import { MemberSettings, type InvitationDelivery, type InvitationExpiry, type InvitationRole, type MemberSettingsData } from "./MemberSettings";
import { clearDraft, isOfflineError, readDraft, saveDraft, type SaveState } from "./state";

const BlockEditor = lazy(() => import("./Editor").then(({ BlockEditor: Editor }) => ({ default: Editor })));

type View = "home" | "page" | "collection" | "templates" | "trash" | "settings";

function memberInvitationDelivery(delivery: string): InvitationDelivery {
  return delivery === "sent" || delivery === "failed" || delivery === "not_configured" ? delivery : "not_requested";
}

const TEMPLATE_DOCUMENTS: Array<{ title: string; description: string; document: BlockDocument }> = [
  {
    title: "Meeting notes",
    description: "Agenda, notes, and action items.",
    document: { type: "doc", content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Agenda" }] },
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Notes" }] },
      { type: "paragraph" },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Action items" }] },
      { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph" }] }] },
    ] },
  },
  {
    title: "Project plan",
    description: "Goals, milestones, and next steps.",
    document: { type: "doc", content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Overview" }] },
      { type: "paragraph", content: [{ type: "text", text: "What are we building, and why now?" }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Milestones" }] },
      { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "First milestone" }] }] }] },
    ] },
  },
  {
    title: "Weekly review",
    description: "Reflect, reset, and plan the week.",
    document: { type: "doc", content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "What went well" }] },
      { type: "paragraph" },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "What I learned" }] },
      { type: "paragraph" },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Next week" }] },
      { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph" }] }] },
    ] },
  },
];

function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  return error instanceof Error ? error.message : "Something went wrong.";
}

function pageChildren(pages: PageSummary[], parentId: string | null): PageSummary[] {
  return pages.filter((page) => page.parentId === parentId).sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
}

function relativeTime(value: string): string {
  const elapsed = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(elapsed)) return "Recently";
  const minutes = Math.max(1, Math.round(elapsed / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function SaveStatus({ state }: { state: SaveState }) {
  if (state === "idle") return null;
  return <span className={`notion-save-state state-${state}`}>{state === "saving" ? <LoaderCircle size={13} className="spin" /> : state === "saved" ? <Check size={13} /> : null}<span>{state === "saving" ? "Saving..." : state === "saved" ? "Saved" : state === "offline" ? "Offline" : "Save failed"}</span></span>;
}

function PageTreeNode({ page, pages, depth, selectedId, favorites, onSelect, onCreateChild, onArchive }: {
  page: PageSummary;
  pages: PageSummary[];
  depth: number;
  selectedId: string | null;
  favorites: Set<string>;
  onSelect: (id: string) => void;
  onCreateChild?: (id: string) => void;
  onArchive?: (page: PageSummary) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const children = pageChildren(pages, page.id);
  return <li>
      <div className={`notion-page-row${selectedId === page.id ? " is-active" : ""}`} style={{ "--depth": depth } as CSSProperties}>
        <button type="button" className={`tree-chevron${children.length === 0 ? " is-empty" : ""}${expanded ? " is-expanded" : ""}`} title={expanded ? "Collapse" : "Expand"} aria-label={expanded ? `Collapse ${page.title}` : `Expand ${page.title}`} onClick={() => setExpanded((value) => !value)}><ChevronRight size={12} /></button>
        <button type="button" className="notion-page-link" onClick={() => onSelect(page.id)}>
          <span className="notion-page-icon">{page.icon || <FileText size={14} />}</span><span>{page.title}</span>{favorites.has(page.id) ? <Star size={11} fill="currentColor" /> : null}
        </button>
        {onCreateChild || onArchive ? <div className="notion-row-actions">
          {onCreateChild ? <button type="button" title={`Add a page inside ${page.title}`} aria-label={`Add a page inside ${page.title}`} onClick={() => onCreateChild(page.id)}><Plus size={13} /></button> : null}
          {onArchive ? <button type="button" title={`Move ${page.title} to Trash`} aria-label={`Move ${page.title} to Trash`} onClick={() => onArchive(page)}><Trash2 size={13} /></button> : null}
        </div> : null}
      </div>
      {children.length && expanded ? <TreeRows pages={pages} parentId={page.id} depth={depth + 1} selectedId={selectedId} favorites={favorites} onSelect={onSelect} onCreateChild={onCreateChild} onArchive={onArchive} /> : null}
    </li>;
}

function TreeRows({ pages, parentId, depth, selectedId, favorites, onSelect, onCreateChild, onArchive }: {
  pages: PageSummary[]; parentId: string | null; depth: number; selectedId: string | null; favorites: Set<string>;
  onSelect: (id: string) => void; onCreateChild?: (id: string) => void; onArchive?: (page: PageSummary) => void;
}) {
  return <ul className="notion-page-list">{pageChildren(pages, parentId).map((page) => <PageTreeNode key={page.id} page={page} pages={pages} depth={depth} selectedId={selectedId} favorites={favorites} onSelect={onSelect} onCreateChild={onCreateChild} onArchive={onArchive} />)}</ul>;
}

function SearchDialog({ pages, onClose, onSelect }: { pages: PageSummary[]; onClose: () => void; onSelect: (id: string) => void }) {
  const dialogRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PageSummary[]>(pages.slice(0, 8));
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!query.trim()) { setResults(pages.slice(0, 8)); return; }
    const timer = window.setTimeout(() => {
      setLoading(true);
      void api.searchPages(query.trim()).then(setResults).catch(() => setResults([])).finally(() => setLoading(false));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [pages, query]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])") ?? []);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return <div className="dialog-scrim" role="presentation" onMouseDown={onClose}>
    <section ref={dialogRef} className="search-dialog" role="dialog" aria-modal="true" aria-label="Search" onMouseDown={(event) => event.stopPropagation()}>
      <div className="search-dialog-input"><Search size={16} /><input aria-label="Search your workspace" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search your workspace" autoFocus /><kbd>ESC</kbd></div>
      <div className="search-dialog-results">
        <p>{query ? "Best matches" : "Recently edited"}</p>
        {loading ? <div className="dialog-empty"><LoaderCircle size={16} className="spin" /> Searching</div> : results.length ? results.map((page) => <button key={page.id} type="button" onClick={() => { onSelect(page.id); onClose(); }}><FileText size={15} /><span><strong>{page.title}</strong><small>Private · {relativeTime(page.updatedAt)}</small></span><ArrowUpRight size={13} /></button>) : <div className="dialog-empty">No results</div>}
      </div>
    </section>
  </div>;
}

function Sidebar({ workspace, pages, collections, selectedId, selectedCollectionId, favorites, view, collapsed, mobileOpen, canEdit, onView, onSearch, onSelect, onSelectCollection, onCreate, onCreateCollection, onCreateChild, onArchive, onToggle, onCloseMobile }: {
  workspace: WorkspaceState; pages: PageSummary[]; collections: CollectionSummary[]; selectedId: string | null; selectedCollectionId: string | null; favorites: Set<string>; view: View; collapsed: boolean; mobileOpen: boolean;
  canEdit: boolean;
  onView: (view: View) => void; onSearch: () => void; onSelect: (id: string) => void; onSelectCollection: (id: string) => void; onCreate: () => void; onCreateCollection: () => void; onCreateChild: (id: string) => void; onArchive: (page: PageSummary) => void; onToggle: () => void; onCloseMobile: () => void;
}) {
  const [privateOpen, setPrivateOpen] = useState(true);
  const favoritePages = pages.filter((page) => favorites.has(page.id));
  return <>
    {mobileOpen ? <button type="button" className="mobile-scrim" aria-label="Close navigation" onClick={onCloseMobile} /> : null}
    <aside className={`notion-sidebar${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-mobile-open" : ""}`} aria-label="Workspace sidebar">
      <div className="workspace-switcher-row">
        <button type="button" className="workspace-switcher" title="Open workspace settings" onClick={() => onView("settings")}><span className="workspace-avatar">{workspace.name.charAt(0).toUpperCase()}</span><strong>{workspace.name}</strong><Settings size={13} /></button>
        {canEdit ? <button type="button" className="sidebar-icon-button" title="New page" aria-label="New page" onClick={onCreate}><Plus size={16} /></button> : null}
        <button type="button" className="sidebar-icon-button mobile-sidebar-close" title="Close sidebar" aria-label="Close sidebar" onClick={onCloseMobile}><X size={16} /></button>
      </div>
      <nav className="notion-primary-nav" aria-label="Workspace navigation">
        <button type="button" onClick={onSearch}><Search size={16} /><span>Search</span><kbd>⌘K</kbd></button>
        <button type="button" className={view === "home" ? "is-active" : ""} onClick={() => onView("home")}><Home size={16} /><span>Home</span></button>
      </nav>
      <div className="notion-sidebar-scroll">
        {favoritePages.length ? <section className="sidebar-section"><div className="sidebar-section-title"><span>Favorites</span></div><ul className="notion-page-list">{favoritePages.map((page) => <li key={page.id}><div className={`notion-page-row${selectedId === page.id ? " is-active" : ""}`}><button type="button" className="notion-page-link" onClick={() => onSelect(page.id)}><span className="notion-page-icon">{page.icon || <FileText size={14} />}</span><span>{page.title}</span></button></div></li>)}</ul></section> : null}
        <section className="sidebar-section">
          <div className="sidebar-section-title"><button type="button" aria-expanded={privateOpen} onClick={() => setPrivateOpen((open) => !open)}><ChevronRight size={11} className={privateOpen ? "is-open" : ""} />Private</button>{canEdit ? <button type="button" title="Add private page" aria-label="Add private page" onClick={onCreate}><Plus size={13} /></button> : null}</div>
          {privateOpen ? <TreeRows pages={pages} parentId={null} depth={0} selectedId={selectedId} favorites={favorites} onSelect={onSelect} onCreateChild={canEdit ? onCreateChild : undefined} onArchive={canEdit ? onArchive : undefined} /> : null}
        </section>
        <section className="sidebar-section">
          <div className="sidebar-section-title"><span>Databases</span>{canEdit ? <button type="button" title="Add database" aria-label="Add database" onClick={onCreateCollection}><Plus size={13} /></button> : null}</div>
          <ul className="notion-page-list">{collections.map((collection) => <li key={collection.id}><div className={`notion-page-row${selectedCollectionId === collection.id ? " is-active" : ""}`}><span className="tree-chevron is-empty" /><button type="button" className="notion-page-link" onClick={() => onSelectCollection(collection.id)}><span className="notion-page-icon"><Database size={14} /></span><span>{collection.name}</span></button></div></li>)}</ul>
        </section>
      </div>
      <nav className="notion-secondary-nav" aria-label="Workspace tools">
        <button type="button" className={view === "settings" ? "is-active" : ""} onClick={() => onView("settings")}><Settings size={15} />Settings</button>
        {canEdit ? <button type="button" className={view === "templates" ? "is-active" : ""} onClick={() => onView("templates")}><LayoutTemplate size={15} />Templates</button> : null}
        <button type="button" className={view === "trash" ? "is-active" : ""} onClick={() => onView("trash")}><Trash2 size={15} />Trash</button>
      </nav>
      <button type="button" className="sidebar-collapse-handle" title={collapsed ? "Expand sidebar" : "Close sidebar"} aria-label={collapsed ? "Expand sidebar" : "Close sidebar"} onClick={onToggle}>{collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}</button>
    </aside>
  </>;
}

function HomeView({ workspace, pages, onSelect, onCreate }: { workspace: WorkspaceState; pages: PageSummary[]; onSelect: (id: string) => void; onCreate?: () => void }) {
  return <main className="notion-home-view"><div className="view-column"><p className="view-eyebrow">{workspace.name}</p><h1>Good {new Date().getHours() < 12 ? "morning" : new Date().getHours() < 18 ? "afternoon" : "evening"}</h1><section className="home-section"><div className="home-section-heading"><h2>Recently edited</h2>{onCreate ? <button type="button" onClick={onCreate}><Plus size={14} /> New page</button> : null}</div><div className="recent-page-grid">{pages.slice(0, 6).map((page) => <button type="button" key={page.id} onClick={() => onSelect(page.id)}><span className="recent-page-icon">{page.icon || <FileText size={18} />}</span><strong>{page.title}</strong><small>{relativeTime(page.updatedAt)}</small></button>)}</div></section></div></main>;
}

function TrashView({ pages, onRestore }: { pages: PageSummary[]; onRestore?: (page: PageSummary) => void }) {
  return <main className="utility-view"><div className="view-column narrow"><h1>Trash</h1><p className="utility-description">Pages in Trash are hidden from your workspace and public links.</p><div className="utility-list">{pages.length ? pages.map((page) => <div key={page.id}><FileText size={16} /><span><strong>{page.title}</strong><small>Deleted {relativeTime(page.updatedAt)}</small></span>{onRestore ? <button type="button" onClick={() => onRestore(page)}><RotateCcw size={14} /> Restore</button> : null}</div>) : <div className="utility-empty"><Trash2 size={24} /><span>Trash is empty</span></div>}</div></div></main>;
}

function TemplatesView({ onUse }: { onUse: (template: typeof TEMPLATE_DOCUMENTS[number]) => void }) {
  return <main className="utility-view"><div className="view-column"><h1>Templates</h1><p className="utility-description">Start with a useful structure, then make it yours.</p><div className="template-grid">{TEMPLATE_DOCUMENTS.map((template) => <button type="button" key={template.title} onClick={() => onUse(template)}><span className="template-preview"><span /><span /><span /></span><strong>{template.title}</strong><small>{template.description}</small></button>)}</div></div></main>;
}

function SettingsView({ workspace, canManageWorkspace, memberSettings, onSave, onExport, onLogout }: { workspace: WorkspaceState; canManageWorkspace: boolean; memberSettings?: ReactNode; onSave: (name: string) => Promise<void>; onExport: (format: "json" | "markdown") => void; onLogout: () => void }) {
  const [name, setName] = useState(workspace.name);
  const [saving, setSaving] = useState(false);
  return <main className="utility-view"><div className="settings-layout"><aside><strong>Settings</strong><span>Workspace</span><span>Export</span>{canManageWorkspace ? <span>Members</span> : null}</aside><div className="settings-content"><section><h1>Workspace</h1><label><span>Name</span><input value={name} readOnly={!canManageWorkspace} onChange={(event) => setName(event.target.value)} maxLength={80} /></label>{canManageWorkspace ? <button type="button" className="notion-primary" disabled={!name.trim() || name.trim() === workspace.name || saving} onClick={() => { setSaving(true); void onSave(name.trim()).finally(() => setSaving(false)); }}>{saving ? "Saving..." : "Save changes"}</button> : null}</section><section><h2>Export</h2><div className="settings-actions"><button type="button" onClick={() => onExport("markdown")}><Download size={14} /> Markdown</button><button type="button" onClick={() => onExport("json")}><Download size={14} /> JSON</button></div></section>{memberSettings}<section><h2>Account</h2><button type="button" className="danger-text-button" onClick={onLogout}><LogOut size={14} /> Sign out</button></section></div></div></main>;
}

export function Workspace({ workspace: initialWorkspace, currentUser, onWorkspaceChange, onLogout }: { workspace: WorkspaceState; currentUser: CurrentUser; onWorkspaceChange: (workspace: WorkspaceState) => void; onLogout: () => Promise<void> }) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [allPages, setAllPages] = useState<PageSummary[]>([]);
  const pages = useMemo(() => allPages.filter((item) => !item.isArchived), [allPages]);
  const archivedPages = useMemo(() => allPages.filter((item) => item.isArchived), [allPages]);
  const [page, setPage] = useState<PageDetail | null>(null);
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
  const [editorState, setEditorState] = useState<{ pageId: string | null; document: BlockDocument }>({ pageId: null, document: EMPTY_DOCUMENT });
  const [title, setTitle] = useState("");
  const [revision, setRevision] = useState(0);
  const [view, setView] = useState<View>("home");
  const [loading, setLoading] = useState(true);
  const [loadingPage, setLoadingPage] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [dirty, setDirty] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const [favorites, setFavorites] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem("potion:favorites") ?? "[]") as string[]));
  const canEdit = currentUser.role === "owner" || currentUser.role === "editor";
  const canManageWorkspace = currentUser.role === "owner";
  const editorDocument = page && editorState.pageId === page.id ? editorState.document : page?.document ?? EMPTY_DOCUMENT;
  const selectedIdRef = useRef<string | null>(null);
  const titleRef = useRef(title);
  const documentRef = useRef(editorDocument);
  const revisionRef = useRef(revision);
  const dirtyRef = useRef(dirty);
  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));
  selectedIdRef.current = page?.id ?? null; titleRef.current = title; documentRef.current = editorDocument; revisionRef.current = revision; dirtyRef.current = dirty;

  const applyPage = useCallback((detail: PageDetail) => {
    const draft = readDraft(detail.id);
    setPage(detail); setSelectedCollectionId(null); setTitle(detail.title); setEditorState({ pageId: detail.id, document: draft ?? detail.document }); setRevision(detail.revision); setDirty(Boolean(draft)); setSaveState(draft ? "error" : "saved"); setView("page"); setActionMessage(""); setShareOpen(false); setPageMenuOpen(false);
  }, []);

  const loadPages = useCallback(async () => { const next = await api.listPages(true); setAllPages(next); return next; }, []);
  const loadCollections = useCallback(async () => { const next = await api.listCollections(); setCollections(next); return next; }, []);
  const loadPage = useCallback(async (id: string) => { setLoadingPage(true); try { applyPage(await api.getPage(id)); } catch (error) { setActionMessage(errorMessage(error)); } finally { setLoadingPage(false); } }, [applyPage]);

  useEffect(() => { void loadPages().catch((error) => setActionMessage(errorMessage(error))).finally(() => setLoading(false)); }, [loadPages]);
  useEffect(() => { void loadCollections().catch((error) => setActionMessage(errorMessage(error))); }, [loadCollections]);
  useEffect(() => { const keydown = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setSearchOpen(true); } if (event.key === "Escape") { setSearchOpen(false); setShareOpen(false); setPageMenuOpen(false); } }; window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown); }, []);
  useEffect(() => { const pointerDown = (event: PointerEvent) => { const target = event.target as Element | null; if (target?.closest(".notion-popover, [data-popover-trigger]")) return; setShareOpen(false); setPageMenuOpen(false); }; window.addEventListener("pointerdown", pointerDown); return () => window.removeEventListener("pointerdown", pointerDown); }, []);

  const savePage = useCallback(async (pageId: string, nextTitle: string, nextDocument: BlockDocument, nextRevision: number) => {
    saveDraft(pageId, nextDocument);
    if (!navigator.onLine) { if (selectedIdRef.current === pageId) setSaveState("offline"); return false; }
    if (selectedIdRef.current === pageId) setSaveState("saving");
    try {
      const saved = await api.updatePage(pageId, { title: nextTitle.trim() || "Untitled", document: nextDocument, revision: nextRevision });
      setAllPages((current) => current.map((item) => item.id === pageId ? saved : item));
      const unchanged = titleRef.current === nextTitle && JSON.stringify(documentRef.current) === JSON.stringify(nextDocument);
      if (selectedIdRef.current === pageId) { setPage(saved); setRevision(saved.revision); if (unchanged) { setTitle(saved.title); setDirty(false); setSaveState("saved"); clearDraft(pageId); } }
      return true;
    } catch (error) { if (selectedIdRef.current === pageId) { setSaveState(isOfflineError(error) ? "offline" : "error"); setActionMessage(errorMessage(error)); } return false; }
  }, []);

  const saveNow = useCallback(async () => {
    const id = selectedIdRef.current; if (!id) return false;
    const snapshot = { title: titleRef.current, document: documentRef.current, revision: revisionRef.current };
    const queued = saveQueueRef.current.catch(() => false).then(() => savePage(id, snapshot.title, snapshot.document, snapshot.revision)); saveQueueRef.current = queued; return queued;
  }, [savePage]);
  useEffect(() => { if (!dirty || !page) return; const timer = window.setTimeout(() => void saveNow(), 700); return () => window.clearTimeout(timer); }, [dirty, editorDocument, page, saveNow, title]);
  useEffect(() => { const offline = () => { if (dirtyRef.current) setSaveState("offline"); }; const online = () => { if (dirtyRef.current) void saveNow(); }; window.addEventListener("offline", offline); window.addEventListener("online", online); return () => { window.removeEventListener("offline", offline); window.removeEventListener("online", online); }; }, [saveNow]);

  const selectPage = async (id: string) => { if (dirtyRef.current) await saveNow(); await loadPage(id); setMobileSidebarOpen(false); };
  const selectCollection = async (id: string) => { if (dirtyRef.current) await saveNow(); setPage(null); setSelectedCollectionId(id); setView("collection"); setMobileSidebarOpen(false); setActionMessage(""); };
  const createPage = async (parentId: string | null = null, document?: BlockDocument, nextTitle = "Untitled") => { if (dirtyRef.current) await saveNow(); const created = await api.createPage({ title: nextTitle, parentId, document }); setAllPages((current) => [...current, created]); applyPage(created); setMobileSidebarOpen(false); };
  const createCollection = async () => { if (dirtyRef.current) await saveNow(); const created = await api.createCollection({ name: "Untitled database" }); setCollections((current) => [...current, created]); setPage(null); setSelectedCollectionId(created.id); setView("collection"); setMobileSidebarOpen(false); };
  const archivePage = async (candidate: PageSummary) => { await api.archivePage(candidate.id); await loadPages(); if (page?.id === candidate.id) { setPage(null); setView("home"); } };
  const restorePage = async (candidate: PageSummary) => { const restored = await api.restorePage(candidate.id); setAllPages((current) => current.map((item) => item.id === restored.id ? restored : item)); };
  const publishPage = async () => { if (!page) return; if (dirtyRef.current && !(await saveNow())) return; const updated = await api.setPublished(page.id, !page.isPublished); if (updated) { setPage(updated); setAllPages((current) => current.map((item) => item.id === updated.id ? updated : item)); } };
  const copyPublicLink = async () => { if (!page?.isPublished) return; await navigator.clipboard.writeText(page.publicUrl ? new URL(page.publicUrl, window.location.origin).toString() : `${window.location.origin}/p/${page.slug}`); setActionMessage("Link copied"); window.setTimeout(() => setActionMessage(""), 1500); };
  const toggleFavorite = () => { if (!page) return; const next = new Set(favorites); if (next.has(page.id)) next.delete(page.id); else next.add(page.id); setFavorites(next); localStorage.setItem("potion:favorites", JSON.stringify([...next])); };
  const chooseIcon = async () => { if (!page) return; const icon = window.prompt("Choose an emoji for this page", page.icon ?? "✦"); if (icon === null) return; const updated = await api.updatePageMetadata(page.id, { icon: icon.trim() || null }); setPage(updated); setAllPages((current) => current.map((item) => item.id === updated.id ? updated : item)); };
  const exportContent = async (format: "json" | "markdown", pageOnly = false) => { const result = await api.export(format, pageOnly ? page?.id : undefined); const url = URL.createObjectURL(result.blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = result.filename; anchor.click(); URL.revokeObjectURL(url); };
  const renameWorkspace = async (name: string) => { if (!workspace.useCase) return; const updated = await api.setupWorkspace({ name, useCase: workspace.useCase }); setWorkspace(updated); onWorkspaceChange(updated); };
  const loadMemberSettings = async (): Promise<MemberSettingsData> => {
    const [members, invitationSettings] = await Promise.all([api.listMembers(), api.listInvitationSettings()]);
    return {
      members: members.map((member) => ({ id: member.userId, displayName: member.displayName, username: member.username, email: member.email, role: member.role })),
      invitations: invitationSettings.invitations.map((invitation) => ({
        id: invitation.id,
        role: invitation.role,
        email: invitation.deliveryEmail,
        status: invitation.acceptedAt !== null ? "accepted" : invitation.revokedAt !== null ? "revoked" : invitation.expiresAt <= Math.floor(Date.now() / 1_000) ? "expired" : "pending",
        expiresAt: new Date(invitation.expiresAt * 1_000).toISOString(),
        acceptedAt: invitation.acceptedAt === null ? null : new Date(invitation.acceptedAt * 1_000).toISOString(),
        delivery: memberInvitationDelivery(invitation.deliveryStatus),
      })),
      emailConfigured: invitationSettings.emailConfigured,
    };
  };
  const createMemberInvitation = async (input: { role: InvitationRole; expiry: InvitationExpiry; email?: string; sendEmail: boolean }) => {
    const hours: Record<InvitationExpiry, number> = { "1_day": 24, "7_days": 7 * 24, "30_days": 30 * 24 };
    const created = await api.createInvitation({ role: input.role, expiresInHours: hours[input.expiry], email: input.email, sendEmail: input.sendEmail });
    return { id: created.invitation.id, role: created.invitation.role, email: created.invitation.deliveryEmail, status: "pending" as const, expiresAt: new Date(created.invitation.expiresAt * 1_000).toISOString(), acceptedAt: null, delivery: memberInvitationDelivery(created.delivery), url: created.inviteUrl };
  };
  const updateCollectionSummary = useCallback((detail: CollectionDetail) => {
    setCollections((current) => {
      const summary: CollectionSummary = { id: detail.id, name: detail.name, description: detail.description, rowCount: detail.rowCount, updatedAt: detail.updatedAt };
      return current.some((collection) => collection.id === detail.id) ? current.map((collection) => collection.id === detail.id ? summary : collection) : [...current, summary];
    });
  }, []);
  const updateCollectionPage = useCallback((summary: PageSummary) => setAllPages((current) => current.some((page) => page.id === summary.id) ? current.map((page) => page.id === summary.id ? summary : page) : [...current, summary]), []);
  const archiveCollectionPage = useCallback((pageId: string) => setAllPages((current) => current.map((page) => page.id === pageId ? { ...page, isArchived: true } : page)), []);

  if (loading) return <main className="loading-shell"><LoaderCircle size={18} className="spin" /> Opening workspace</main>;
  return <div className={`notion-app${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
    <Sidebar workspace={workspace} pages={pages} collections={collections} selectedId={page?.id ?? null} selectedCollectionId={selectedCollectionId} favorites={favorites} view={view} collapsed={sidebarCollapsed} mobileOpen={mobileSidebarOpen} canEdit={canEdit} onView={(next) => { setView(next); setPage(null); setSelectedCollectionId(null); setMobileSidebarOpen(false); }} onSearch={() => setSearchOpen(true)} onSelect={(id) => void selectPage(id)} onSelectCollection={(id) => void selectCollection(id)} onCreate={() => void createPage(null)} onCreateCollection={() => void createCollection()} onCreateChild={(id) => void createPage(id)} onArchive={(candidate) => void archivePage(candidate)} onToggle={() => setSidebarCollapsed((value) => !value)} onCloseMobile={() => setMobileSidebarOpen(false)} />
    <section className="notion-main">
      <header className="notion-topbar">
        <div className="topbar-left"><button type="button" className="mobile-menu" title="Open sidebar" aria-label="Open sidebar" onClick={() => setMobileSidebarOpen(true)}><Menu size={17} /></button><span>{view === "page" ? page?.title ?? "Untitled" : view === "collection" ? collections.find((collection) => collection.id === selectedCollectionId)?.name ?? "Database" : view === "home" ? "Home" : view === "templates" ? "Templates" : view === "trash" ? "Trash" : "Settings"}</span></div>
        {view === "page" && page ? <div className="topbar-right"><SaveStatus state={saveState} />{canManageWorkspace ? <button type="button" data-popover-trigger aria-expanded={shareOpen} onClick={() => { setPageMenuOpen(false); setShareOpen((open) => !open); }}>Share</button> : null}<button type="button" title={favorites.has(page.id) ? "Remove from Favorites" : "Add to Favorites"} aria-label={favorites.has(page.id) ? "Remove from Favorites" : "Add to Favorites"} onClick={toggleFavorite}><Star size={16} fill={favorites.has(page.id) ? "currentColor" : "none"} /></button>{canEdit ? <button type="button" data-popover-trigger title="More" aria-label="More" aria-expanded={pageMenuOpen} onClick={() => { setShareOpen(false); setPageMenuOpen((open) => !open); }}><MoreHorizontal size={17} /></button> : null}</div> : null}
        {shareOpen && page && canManageWorkspace ? <div className="notion-popover share-popover"><strong>Share</strong><div className="share-row"><span><strong>Publish to web</strong><small>Anyone with the link can view</small></span><button type="button" role="switch" aria-checked={page.isPublished} className={`notion-toggle${page.isPublished ? " is-on" : ""}`} aria-label="Publish to web" onClick={() => void publishPage()}><span /></button></div>{page.isPublished ? <button type="button" className="popover-action" onClick={() => void copyPublicLink()}><Copy size={14} /> Copy web link</button> : null}</div> : null}
        {pageMenuOpen && page && canEdit ? <div className="notion-popover page-menu"><button type="button" onClick={() => void exportContent("markdown", true)}><Download size={14} /> Export as Markdown</button><button type="button" onClick={() => void exportContent("json", true)}><Download size={14} /> Export as JSON</button><div className="menu-divider" /><button type="button" onClick={() => void archivePage(page)}><Archive size={14} /> Move to Trash</button></div> : null}
      </header>
      {actionMessage ? <div className="notion-toast" role="status">{actionMessage}<button type="button" aria-label="Dismiss" onClick={() => setActionMessage("")}><X size={13} /></button></div> : null}
      {view === "home" ? <HomeView workspace={workspace} pages={[...pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))} onSelect={(id) => void selectPage(id)} onCreate={canEdit ? () => void createPage(null) : undefined} /> : null}
      {view === "templates" && canEdit ? <TemplatesView onUse={(template) => void createPage(null, template.document, template.title)} /> : null}
      {view === "trash" ? <TrashView pages={archivedPages} onRestore={canEdit ? (candidate) => void restorePage(candidate) : undefined} /> : null}
      {view === "settings" ? <SettingsView workspace={workspace} canManageWorkspace={canManageWorkspace} memberSettings={<MemberSettings currentMemberId={currentUser.id} initialData={{ members: [{ id: currentUser.id, displayName: currentUser.displayName, username: currentUser.username, email: currentUser.email, role: currentUser.role }], invitations: [], emailConfigured: false }} load={canManageWorkspace ? loadMemberSettings : undefined} createInvitation={canManageWorkspace ? createMemberInvitation : undefined} revokeInvitation={canManageWorkspace ? api.revokeInvitation : undefined} changeMemberRole={canManageWorkspace ? api.changeMemberRole : undefined} removeMember={canManageWorkspace ? api.removeMember : undefined} />} onSave={renameWorkspace} onExport={(format) => void exportContent(format)} onLogout={() => void onLogout()} /> : null}
      {view === "collection" && selectedCollectionId ? <CollectionSurface collectionId={selectedCollectionId} canEdit={canEdit} onOpenPage={(id) => void selectPage(id)} onPageChange={updateCollectionPage} onPageArchived={archiveCollectionPage} onCollectionChange={updateCollectionSummary} /> : null}
      {view === "page" && page ? <main className="notion-page-view"><article className="notion-page-column"><div className="page-hover-actions">{canEdit && !page.icon ? <button type="button" onClick={() => void chooseIcon()}>Add icon</button> : null}</div>{page.icon ? canEdit ? <button type="button" className="page-icon-large" title="Change icon" aria-label="Change page icon" onClick={() => void chooseIcon()}>{page.icon}</button> : <span className="page-icon-large" aria-hidden="true">{page.icon}</span> : null}<input className="notion-title-input" value={title} readOnly={!canEdit} onChange={(event) => { setTitle(event.target.value); setDirty(true); }} placeholder="Untitled" aria-label="Page title" />{loadingPage ? <div className="editor-loading" /> : <Suspense fallback={<div className="editor-loading" />}><BlockEditor key={page.id} document={editorDocument} readOnly={!canEdit} onChange={(next) => { if (!canEdit || selectedIdRef.current !== page.id) return; setEditorState((current) => current.pageId === page.id ? { pageId: page.id, document: next } : current); setDirty(true); }} /></Suspense>}</article></main> : null}
    </section>
    {searchOpen ? <SearchDialog pages={pages} onClose={() => setSearchOpen(false)} onSelect={(id) => void selectPage(id)} /> : null}
  </div>;
}
