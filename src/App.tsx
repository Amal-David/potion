import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, FormEvent, ReactNode } from "react";
import {
  Archive,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CloudOff,
  Download,
  FileText,
  Flame,
  LoaderCircle,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Send,
  Share2,
  Sparkles,
  X,
} from "lucide-react";
import type { BlockDocument, PageDetail, PageSummary } from "../shared/contracts";
import { EMPTY_DOCUMENT } from "../shared/contracts";
import { api, ApiRequestError } from "./api";
import { documentToText } from "./document";
import { clearDraft, isOfflineError, readDraft, saveDraft, saveStateLabel, type SaveState } from "./state";

type BootState = "loading" | "login" | "workspace" | "error";

const BlockEditor = lazy(() =>
  import("./Editor").then(({ BlockEditor: Editor }) => ({ default: Editor })),
);

function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Try again.";
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getTime() === 0) return "Not saved yet";
  return `Edited ${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date)}`;
}

function pageChildren(pages: PageSummary[], parentId: string | null): PageSummary[] {
  return pages
    .filter((page) => page.parentId === parentId)
    .sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
}

function SaveIndicator({ state }: { state: SaveState }) {
  const Icon = state === "offline" ? CloudOff : state === "error" ? CircleAlert : state === "saving" ? LoaderCircle : Check;
  return (
    <div className={`save-indicator save-${state}`} aria-live="polite">
      <Icon size={14} className={state === "saving" ? "spin" : undefined} />
      <span>{saveStateLabel(state)}</span>
    </div>
  );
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
    } catch (loginError) {
      setError(errorMessage(loginError));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="login-shell">
      <section className="login-panel" aria-labelledby="login-title">
        <div className="login-brand">
          <span className="brand-mark" aria-hidden="true"><Flame size={18} fill="currentColor" /></span>
          <span>Quillflare</span>
        </div>
        <div className="login-heading">
          <p className="eyebrow">Private workspace</p>
          <h1 id="login-title">Welcome back.</h1>
          <p>Sign in to continue writing.</p>
        </div>
        <form className="login-form" onSubmit={submit}>
          <label htmlFor="password">Owner passphrase</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            autoFocus
            required
          />
          {error && <p className="form-error" role="alert"><CircleAlert size={14} /> {error}</p>}
          <button className="primary-button login-button" type="submit" disabled={!password || submitting}>
            {submitting ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
            <span>{submitting ? "Signing in" : "Enter workspace"}</span>
          </button>
        </form>
      </section>
    </main>
  );
}

function PageRow({
  page,
  depth,
  selected,
  onSelect,
  onArchive,
}: {
  page: PageSummary & { children?: ReactNode };
  depth: number;
  selected: boolean;
  onSelect: (pageId: string) => void;
  onArchive: (page: PageSummary) => void;
}) {
  return (
    <li className="page-tree-item">
      <div className={`page-row${selected ? " is-selected" : ""}`} style={{ "--depth": depth } as CSSProperties}>
        <button type="button" className="page-row-main" onClick={() => onSelect(page.id)} aria-current={selected ? "page" : undefined}>
          <span className="page-row-icon" aria-hidden="true">{page.icon || <FileText size={14} />}</span>
          <span className="page-row-title">{page.title}</span>
          {page.isPublished && <span className="published-dot" title="Published" aria-label="Published" />}
        </button>
        <button
          type="button"
          className="icon-button page-row-action"
          title={`Archive ${page.title}`}
          aria-label={`Archive ${page.title}`}
          onClick={() => onArchive(page)}
        >
          <Archive size={13} />
        </button>
      </div>
      {page.children}
    </li>
  );
}

function TreeRows({
  pages,
  parentId,
  depth,
  selectedId,
  onSelect,
  onArchive,
}: {
  pages: PageSummary[];
  parentId: string | null;
  depth: number;
  selectedId: string | null;
  onSelect: (pageId: string) => void;
  onArchive: (page: PageSummary) => void;
}) {
  return (
    <ul className="page-tree-list">
      {pageChildren(pages, parentId).map((page) => (
        <PageRow
          key={page.id}
          page={{
            ...page,
            children: (
              <TreeRows
                pages={pages}
                parentId={page.id}
                depth={depth + 1}
                selectedId={selectedId}
                onSelect={onSelect}
                onArchive={onArchive}
              />
            ),
          } as PageSummary & { children: ReactNode }}
          depth={depth}
          selected={selectedId === page.id}
          onSelect={onSelect}
          onArchive={onArchive}
        />
      ))}
    </ul>
  );
}

function SearchRows({
  pages,
  selectedId,
  onSelect,
  onArchive,
}: {
  pages: PageSummary[];
  selectedId: string | null;
  onSelect: (pageId: string) => void;
  onArchive: (page: PageSummary) => void;
}) {
  return (
    <ul className="page-tree-list search-results">
      {pages.map((page) => (
        <PageRow key={page.id} page={page} depth={0} selected={page.id === selectedId} onSelect={onSelect} onArchive={onArchive} />
      ))}
    </ul>
  );
}

function Sidebar({
  collapsed,
  mobileOpen,
  pages,
  visiblePages,
  searchQuery,
  selectedId,
  onCreate,
  onSelect,
  onArchive,
  onSearch,
  onToggle,
  onCloseMobile,
}: {
  collapsed: boolean;
  mobileOpen: boolean;
  pages: PageSummary[];
  visiblePages: PageSummary[];
  searchQuery: string;
  selectedId: string | null;
  onCreate: () => void;
  onSelect: (pageId: string) => void;
  onArchive: (page: PageSummary) => void;
  onSearch: (value: string) => void;
  onToggle: () => void;
  onCloseMobile: () => void;
}) {
  return (
    <>
      {mobileOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={onCloseMobile} />}
      <aside className={`sidebar${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-mobile-open" : ""}`}>
        <div className="sidebar-topline">
          <div className="workspace-brand"><span className="brand-mark" aria-hidden="true"><Flame size={15} fill="currentColor" /></span><span>Quillflare</span></div>
          <button type="button" className="icon-button sidebar-collapse" title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={onToggle}>
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
          <button type="button" className="icon-button mobile-close" title="Close sidebar" aria-label="Close sidebar" onClick={onCloseMobile}><X size={17} /></button>
        </div>
        <div className="sidebar-tools">
          <label className="search-field">
            <Search size={15} aria-hidden="true" />
            <input value={searchQuery} onChange={(event) => onSearch(event.target.value)} placeholder="Search pages" aria-label="Search pages" />
            {searchQuery && <button type="button" className="search-clear" onClick={() => onSearch("")} aria-label="Clear search"><X size={13} /></button>}
          </label>
          <button type="button" className="new-page-button" onClick={onCreate}><Plus size={15} /><span>New page</span></button>
        </div>
        <div className="sidebar-label-row"><span>{searchQuery ? "Results" : "Pages"}</span><span className="page-count">{visiblePages.length}</span></div>
        <nav className="page-tree" aria-label="Pages">
          {visiblePages.length === 0 ? (
            <div className="empty-pages"><BookOpen size={21} /><p>{searchQuery ? "No pages found" : "Create your first page"}</p></div>
          ) : searchQuery ? (
            <SearchRows pages={visiblePages} selectedId={selectedId} onSelect={onSelect} onArchive={onArchive} />
          ) : (
            <TreeRows pages={pages} parentId={null} depth={0} selectedId={selectedId} onSelect={onSelect} onArchive={onArchive} />
          )}
        </nav>
      </aside>
    </>
  );
}

function Workspace({ onLogout }: { onLogout: () => Promise<void> }) {
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [page, setPage] = useState<PageDetail | null>(null);
  const [editorDocument, setEditorDocument] = useState<BlockDocument>(EMPTY_DOCUMENT);
  const [title, setTitle] = useState("");
  const [revision, setRevision] = useState(0);
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<PageSummary[] | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingPage, setLoadingPage] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [actionError, setActionError] = useState("");
  const [recoveredDraft, setRecoveredDraft] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);

  const selectedIdRef = useRef<string | null>(null);
  const titleRef = useRef(title);
  const documentRef = useRef(editorDocument);
  const revisionRef = useRef(revision);
  const dirtyRef = useRef(dirty);
  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));
  selectedIdRef.current = selectedPageId;
  titleRef.current = title;
  documentRef.current = editorDocument;
  revisionRef.current = revision;
  dirtyRef.current = dirty;

  const applyPage = useCallback((detail: PageDetail) => {
    const draft = readDraft(detail.id);
    setPage(detail);
    setSelectedPageId(detail.id);
    setTitle(detail.title);
    setEditorDocument(draft ?? detail.document);
    setRevision(detail.revision);
    setRecoveredDraft(Boolean(draft));
    setDirty(Boolean(draft));
    setSaveState(draft ? "error" : "saved");
    setActionError("");
  }, []);

  const loadPage = useCallback(async (pageId: string) => {
    setLoadingPage(true);
    setActionError("");
    try {
      applyPage(await api.getPage(pageId));
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setLoadingPage(false);
    }
  }, [applyPage]);

  const loadPages = useCallback(async () => {
    setLoading(true);
    try {
      const nextPages = (await api.listPages()).filter((candidate) => !candidate.isArchived);
      setPages(nextPages);
      if (nextPages.length > 0) {
        await loadPage(nextPages[0].id);
      } else {
        setPage(null);
        setSelectedPageId(null);
        setEditorDocument(EMPTY_DOCUMENT);
        setTitle("");
        setSaveState("idle");
      }
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [loadPage]);

  useEffect(() => {
    void loadPages();
  }, [loadPages]);

  const savePage = useCallback(async (pageId: string, nextTitle: string, nextDocument: BlockDocument, nextRevision: number) => {
    saveDraft(pageId, nextDocument);
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (selectedIdRef.current === pageId) setSaveState("offline");
      return false;
    }

    if (selectedIdRef.current === pageId) setSaveState("saving");
    try {
      const savedPage = await api.updatePage(pageId, {
        title: nextTitle.trim() || "Untitled page",
        document: nextDocument,
        revision: nextRevision,
      });
      setPages((current) => current.map((candidate) => candidate.id === pageId ? savedPage : candidate));
      const stillCurrent = selectedIdRef.current === pageId;
      const stillSameContent = titleRef.current === nextTitle && JSON.stringify(documentRef.current) === JSON.stringify(nextDocument);
      if (stillCurrent) {
        setPage(savedPage);
        setRevision(savedPage.revision);
        if (stillSameContent) {
          setTitle(savedPage.title);
          clearDraft(pageId);
          setDirty(false);
          setSaveState("saved");
          setRecoveredDraft(false);
        }
      }
      return true;
    } catch (error) {
      if (selectedIdRef.current === pageId) {
        setSaveState(isOfflineError(error) ? "offline" : "error");
        setActionError(errorMessage(error));
      }
      return false;
    }
  }, []);

  const saveNow = useCallback(async () => {
    const pageId = selectedIdRef.current;
    if (!pageId) return false;
    const nextTitle = titleRef.current;
    const nextDocument = documentRef.current;
    const nextRevision = revisionRef.current;
    const queuedSave = saveQueueRef.current
      .catch(() => false)
      .then(() => savePage(pageId, nextTitle, nextDocument, nextRevision));
    saveQueueRef.current = queuedSave;
    return queuedSave;
  }, [savePage]);

  useEffect(() => {
    if (!dirty || !selectedPageId) return;
    const timer = window.setTimeout(() => void saveNow(), 850);
    return () => window.clearTimeout(timer);
  }, [dirty, editorDocument, saveNow, selectedPageId, title]);

  useEffect(() => {
    const markOffline = () => {
      if (dirtyRef.current) setSaveState("offline");
    };
    const retryOnline = () => {
      if (dirtyRef.current) void saveNow();
    };
    window.addEventListener("offline", markOffline);
    window.addEventListener("online", retryOnline);
    return () => {
      window.removeEventListener("offline", markOffline);
      window.removeEventListener("online", retryOnline);
    };
  }, [saveNow]);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void api.searchPages(searchQuery.trim()).then(setSearchResults).catch(() => {
        const normalized = searchQuery.trim().toLowerCase();
        setSearchResults(pages.filter((candidate) => candidate.title.toLowerCase().includes(normalized)));
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [pages, searchQuery]);

  const visiblePages = searchQuery.trim() ? (searchResults ?? []) : pages;

  const handleSelect = async (pageId: string) => {
    if (pageId === selectedPageId) {
      setMobileSidebarOpen(false);
      return;
    }
    if (dirty && selectedPageId) await saveNow();
    await loadPage(pageId);
    setMobileSidebarOpen(false);
  };

  const handleCreate = async () => {
    setActionError("");
    try {
      if (dirty && selectedPageId) await saveNow();
      const created = await api.createPage({ title: "Untitled page", parentId: selectedPageId });
      setPages((current) => [...current, created]);
      applyPage(created);
      setMobileSidebarOpen(false);
    } catch (error) {
      setActionError(errorMessage(error));
    }
  };

  const handleArchive = async (candidate: PageSummary) => {
    if (!window.confirm(`Archive “${candidate.title}”?`)) return;
    try {
      await api.archivePage(candidate.id);
      const nextPages = pages.filter((item) => item.id !== candidate.id);
      setPages(nextPages);
      if (candidate.id === selectedPageId) {
        const nextPage = nextPages[0];
        if (nextPage) await loadPage(nextPage.id);
        else {
          setPage(null);
          setSelectedPageId(null);
          setTitle("");
          setEditorDocument(EMPTY_DOCUMENT);
        }
      }
    } catch (error) {
      setActionError(errorMessage(error));
    }
  };

  const handlePublish = async () => {
    if (!page || publishBusy) return;
    setPublishBusy(true);
    setActionError("");
    try {
      if (dirty && !(await saveNow())) return;
      const nextPublished = !page.isPublished;
      const response = await api.setPublished(page.id, nextPublished);
      const updated = response ?? { ...page, isPublished: nextPublished };
      setPage(updated);
      setPages((current) => current.map((candidate) => candidate.id === updated.id ? updated : candidate));
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setPublishBusy(false);
    }
  };

  const handleCopyLink = async () => {
    if (!page?.isPublished) return;
    const url = page.publicUrl ?? `${window.location.origin}/p/${page.slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setActionError("Link copied");
      window.setTimeout(() => setActionError(""), 1800);
    } catch {
      setActionError("Could not copy the link");
    }
  };

  const handleExport = async (format: "json" | "markdown", scope: "page" | "workspace") => {
    if (exportBusy) return;
    setExportBusy(true);
    setExportOpen(false);
    setActionError("");
    try {
      const result = await api.export(format, scope === "page" ? selectedPageId ?? undefined : undefined);
      const url = URL.createObjectURL(result.blob);
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = result.filename;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setExportBusy(false);
    }
  };

  const pageText = useMemo(() => documentToText(editorDocument), [editorDocument]);

  if (loading) {
    return <LoadingScreen />;
  }

  return (
    <div className={`workspace-shell${sidebarCollapsed ? " sidebar-is-collapsed" : ""}`}>
      <Sidebar
        collapsed={sidebarCollapsed}
        mobileOpen={mobileSidebarOpen}
        pages={pages}
        visiblePages={visiblePages}
        searchQuery={searchQuery}
        selectedId={selectedPageId}
        onCreate={handleCreate}
        onSelect={handleSelect}
        onArchive={handleArchive}
        onSearch={setSearchQuery}
        onToggle={() => setSidebarCollapsed((collapsed) => !collapsed)}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />
      <section className="workspace-main">
        <header className="topbar">
          <div className="topbar-leading">
            <button type="button" className="icon-button mobile-menu-button" title="Open navigation" aria-label="Open navigation" onClick={() => setMobileSidebarOpen(true)}><Menu size={18} /></button>
            <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{page?.title || "No pages yet"}</strong></div>
          </div>
          <div className="topbar-actions">
            <SaveIndicator state={saveState} />
            {(saveState === "error" || saveState === "offline") && dirty && <button type="button" className="retry-button" title="Retry save" aria-label="Retry save" onClick={() => void saveNow()}><RefreshCw size={14} /><span>Retry</span></button>}
            {page?.isPublished && <button type="button" className="icon-button" title="Copy public link" aria-label="Copy public link" onClick={handleCopyLink}><Share2 size={16} /></button>}
            <div className="export-menu">
              <button type="button" className="toolbar-action" title="Export" aria-label="Export" aria-expanded={exportOpen} onClick={() => setExportOpen((open) => !open)}><Download size={15} /><span>Export</span><ChevronDown size={13} /></button>
              {exportOpen && (
                <div className="export-popover" role="menu">
                  <p>Export</p>
                  <button type="button" role="menuitem" onClick={() => void handleExport("markdown", "page")} disabled={!page}><FileText size={15} /><span>Current page as Markdown</span></button>
                  <button type="button" role="menuitem" onClick={() => void handleExport("json", "page")} disabled={!page}><CodeIcon /><span>Current page as JSON</span></button>
                  <div className="menu-separator" />
                  <button type="button" role="menuitem" onClick={() => void handleExport("markdown", "workspace")}><BookOpen size={15} /><span>Workspace as Markdown</span></button>
                  <button type="button" role="menuitem" onClick={() => void handleExport("json", "workspace")}><CodeIcon /><span>Workspace as JSON</span></button>
                </div>
              )}
            </div>
            {page && <button type="button" className={`publish-button${page.isPublished ? " is-published" : ""}`} title={page.isPublished ? "Unpublish page" : "Publish page"} aria-label={page.isPublished ? "Unpublish page" : "Publish page"} onClick={() => void handlePublish()} disabled={publishBusy}><Send size={14} /><span>{publishBusy ? "Working" : page.isPublished ? "Unpublish" : "Publish"}</span></button>}
            <button type="button" className="icon-button" title="Sign out" aria-label="Sign out" onClick={() => void onLogout()}><LogOut size={16} /></button>
          </div>
        </header>
        {actionError && <div className={`action-banner${actionError === "Link copied" ? " is-success" : ""}`} role="status"><span>{actionError}</span><button type="button" className="icon-button" aria-label="Dismiss message" onClick={() => setActionError("")}><X size={14} /></button></div>}
        <main className="editor-pane">
          {page ? (
            <>
              <div className="page-heading">
                <div className="page-title-line">
                  <span className="page-title-icon" aria-hidden="true">{page.icon || <FileText size={18} />}</span>
                  <input
                    className="page-title-input"
                    value={title}
                    onChange={(event) => {
                      setTitle(event.target.value);
                      setDirty(true);
                    }}
                    onBlur={() => {
                      if (!title.trim()) setTitle("Untitled page");
                    }}
                    aria-label="Page title"
                  />
                </div>
                <div className="page-meta"><span>{formatUpdatedAt(page.updatedAt)}</span><span className="meta-dot" />{page.isPublished ? <span className="published-label">Public</span> : <span>Private</span>}{recoveredDraft && <span className="recovered-label">Recovered local draft</span>}</div>
              </div>
              {loadingPage ? <div className="editor-loading" aria-label="Loading page" /> : <Suspense fallback={<div className="editor-loading" aria-label="Loading editor" />}><BlockEditor key={page.id} document={editorDocument} onChange={(nextDocument) => { setEditorDocument(nextDocument); setDirty(true); }} /></Suspense>}
              <div className="editor-footer"><span>{pageText.length > 0 ? `${pageText.length.toLocaleString()} characters` : "Empty page"}</span><span>Revision {revision || 1}</span></div>
            </>
          ) : (
            <EmptyWorkspace onCreate={handleCreate} />
          )}
        </main>
      </section>
    </div>
  );
}

function CodeIcon() {
  return <span className="code-icon" aria-hidden="true">{`{ }`}</span>;
}

function EmptyWorkspace({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="empty-workspace">
      <div className="empty-workspace-icon"><FileText size={21} /></div>
      <h1>Your workspace is ready.</h1>
      <p>Create a page to begin.</p>
      <button type="button" className="primary-button" onClick={onCreate}><Plus size={16} /><span>New page</span></button>
    </div>
  );
}

function LoadingScreen() {
  return <main className="loading-shell"><LoaderCircle size={22} className="spin" /><span>Opening workspace</span></main>;
}

export function App() {
  const [bootState, setBootState] = useState<BootState>("loading");
  const [bootError, setBootError] = useState("");

  const checkSession = useCallback(async () => {
    setBootState("loading");
    setBootError("");
    try {
      const session = await api.getSession();
      setBootState(session.authenticated ? "workspace" : "login");
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) {
        setBootState("login");
      } else {
        setBootError(errorMessage(error));
        setBootState("error");
      }
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  const handleLogin = async (password: string) => {
    const session = await api.login(password);
    if (!session.authenticated) throw new ApiRequestError("That passphrase was not accepted.", 401, "INVALID_CREDENTIALS");
    setBootState("workspace");
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      setBootState("login");
    }
  };

  if (bootState === "loading") return <LoadingScreen />;
  if (bootState === "login") return <LoginScreen onLogin={handleLogin} />;
  if (bootState === "error") {
    return (
      <main className="loading-shell error-shell">
        <CircleAlert size={22} />
        <span>{bootError || "Workspace unavailable"}</span>
        <button type="button" className="secondary-button" onClick={() => void checkSession()}>Retry</button>
      </main>
    );
  }
  return <Workspace onLogout={handleLogout} />;
}
