import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { BubbleMenu, FloatingMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import {
  Bold, CheckSquare, Code2, GripVertical, Heading1, Heading2, Heading3, ImagePlus,
  Italic, Link2, List, ListOrdered, Minus, Pilcrow, Plus, Quote, Redo2,
  SquareCode, Strikethrough, Undo2,
} from "lucide-react";
import type { BlockDocument } from "../shared/contracts";
import { serializeEditorJson } from "./document";

interface EditorProps {
  document: BlockDocument;
  onChange: (document: BlockDocument) => void;
  readOnly?: boolean;
}

type EditorInstance = NonNullable<ReturnType<typeof useEditor>>;
type BlockAction = { label: string; detail: string; keywords: string; icon: typeof Heading1; run: (editor: EditorInstance) => void };
const BUBBLE_OPTIONS = { placement: "top" as const };
const FLOATING_OPTIONS = { placement: "left-start" as const };

function ToolButton({ label, active = false, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" className={`context-tool${active ? " is-active" : ""}`} title={label} aria-label={label} onClick={onClick}>{children}</button>;
}

export function BlockEditor({ document, onChange, readOnly = false }: EditorProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [selectedAction, setSelectedAction] = useState(0);
  const [menuPosition, setMenuPosition] = useState({ top: 34, left: 0 });

  const editor = useEditor({
    immediatelyRender: false,
    editable: !readOnly,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      Link.configure({ openOnClick: false, autolink: true, HTMLAttributes: { rel: "noopener noreferrer" } }),
      Image.configure({ allowBase64: false, HTMLAttributes: { class: "editor-image" } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: "Type '/' for commands" }),
    ],
    content: document,
    onUpdate: ({ editor: current }) => {
      onChange(serializeEditorJson(current.getJSON()));
      const { $from } = current.state.selection;
      const text = $from.parent.textContent.slice(0, $from.parentOffset);
      const match = text.match(/^\/([^\s]*)$/);
      setSlashQuery(match ? match[1].toLowerCase() : null);
      if (match) {
        const frame = current.view.dom.closest(".editor-frame")?.getBoundingClientRect();
        const cursor = current.view.coordsAtPos($from.pos);
        if (frame) setMenuPosition({ top: cursor.bottom - frame.top + 5, left: Math.max(0, Math.min(cursor.left - frame.left, frame.width - 310)) });
      }
    },
  });

  const activeState = useEditorState({
    editor,
    selector: ({ editor: current }) => current ? ({
      heading: current.isActive("heading", { level: 1 }) ? 1 : current.isActive("heading", { level: 2 }) ? 2 : current.isActive("heading", { level: 3 }) ? 3 : 0,
      bold: current.isActive("bold"), italic: current.isActive("italic"), strike: current.isActive("strike"), code: current.isActive("code"), link: current.isActive("link"),
    }) : null,
  }) ?? { heading: 0, bold: false, italic: false, strike: false, code: false, link: false };

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly);
    const current = serializeEditorJson(editor.getJSON());
    if (JSON.stringify(current) !== JSON.stringify(document)) editor.commands.setContent(document, { emitUpdate: false });
  }, [document, editor, readOnly]);

  const addLink = () => {
    if (!editor) return;
    const previous = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("Paste a link", previous ?? "https://");
    if (url === null) return;
    if (!url.trim()) editor.chain().focus().extendMarkRange("link").unsetLink().run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run();
  };

  const addImage = () => {
    if (!editor) return;
    const url = window.prompt("Paste an image URL", "https://");
    if (url?.trim()) editor.chain().focus().setImage({ src: url.trim(), alt: "" }).run();
  };

  const actions = useMemo<BlockAction[]>(() => [
    { label: "Text", detail: "Plain text block", keywords: "paragraph plain", icon: Pilcrow, run: (current) => current.chain().focus().setParagraph().run() },
    { label: "Heading 1", detail: "Large section heading", keywords: "title h1", icon: Heading1, run: (current) => current.chain().focus().setHeading({ level: 1 }).run() },
    { label: "Heading 2", detail: "Medium section heading", keywords: "subtitle h2", icon: Heading2, run: (current) => current.chain().focus().setHeading({ level: 2 }).run() },
    { label: "Heading 3", detail: "Small section heading", keywords: "subtitle h3", icon: Heading3, run: (current) => current.chain().focus().setHeading({ level: 3 }).run() },
    { label: "Bulleted list", detail: "Create a simple list", keywords: "unordered bullet", icon: List, run: (current) => current.chain().focus().toggleBulletList().run() },
    { label: "Numbered list", detail: "Create a numbered list", keywords: "ordered number", icon: ListOrdered, run: (current) => current.chain().focus().toggleOrderedList().run() },
    { label: "To-do list", detail: "Track a task", keywords: "task checkbox", icon: CheckSquare, run: (current) => current.chain().focus().toggleTaskList().run() },
    { label: "Quote", detail: "Capture a quotation", keywords: "blockquote", icon: Quote, run: (current) => current.chain().focus().toggleBlockquote().run() },
    { label: "Code", detail: "Write a code snippet", keywords: "preformatted", icon: SquareCode, run: (current) => current.chain().focus().toggleCodeBlock().run() },
    { label: "Divider", detail: "Visually divide blocks", keywords: "line horizontal rule", icon: Minus, run: (current) => current.chain().focus().setHorizontalRule().run() },
    { label: "Image", detail: "Embed an image from a URL", keywords: "photo picture media", icon: ImagePlus, run: () => addImage() },
  ], [editor]);

  const filteredActions = useMemo(() => actions.filter((action) => {
    if (!slashQuery) return true;
    const haystack = `${action.label} ${action.keywords}`.toLowerCase();
    return haystack.includes(slashQuery);
  }), [actions, slashQuery]);

  const runAction = (action: BlockAction) => {
    if (!editor) return;
    if (slashQuery !== null) {
      const { $from } = editor.state.selection;
      editor.chain().focus().deleteRange({ from: $from.start(), to: $from.pos }).run();
    }
    action.run(editor);
    setSlashQuery(null);
    setMenuOpen(false);
  };

  useEffect(() => { setSelectedAction(0); }, [menuOpen, slashQuery]);
  useEffect(() => {
    if (!editor) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (slashQuery === null && !menuOpen) return;
      if (event.key === "Escape") { event.preventDefault(); setSlashQuery(null); setMenuOpen(false); return; }
      if (!filteredActions.length) return;
      if (event.key === "ArrowDown") { event.preventDefault(); setSelectedAction((index) => (index + 1) % filteredActions.length); }
      if (event.key === "ArrowUp") { event.preventDefault(); setSelectedAction((index) => (index - 1 + filteredActions.length) % filteredActions.length); }
      if (event.key === "Enter") { event.preventDefault(); runAction(filteredActions[Math.min(selectedAction, filteredActions.length - 1)]); }
    };
    editor.view.dom.addEventListener("keydown", handleKeyDown, true);
    return () => editor.view.dom.removeEventListener("keydown", handleKeyDown, true);
  }, [editor, filteredActions, menuOpen, selectedAction, slashQuery]);
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".slash-menu, .block-controls, .mobile-editor-toolbar")) return;
      setMenuOpen(false);
      if (!target?.closest(".editor-content")) setSlashQuery(null);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, []);

  if (!editor) return <div className="editor-loading" aria-label="Loading editor" />;

  const toggleMenu = () => {
    if (!menuOpen) {
      const frame = editor.view.dom.closest(".editor-frame")?.getBoundingClientRect();
      const cursor = editor.view.coordsAtPos(editor.state.selection.from);
      if (frame) setMenuPosition({ top: cursor.bottom - frame.top + 5, left: Math.max(0, Math.min(cursor.left - frame.left, frame.width - 310)) });
    }
    setMenuOpen((open) => !open);
  };

  const commandMenu = (slashQuery !== null || menuOpen) ? (
    <div className="slash-menu" role="menu" aria-label="Insert a block">
      <p>Basic blocks</p>
      <div className="slash-menu-list">
        {filteredActions.length ? filteredActions.map(({ label, detail, icon: Icon, ...action }, index) => (
          <button type="button" role="menuitem" aria-selected={selectedAction === index} className={selectedAction === index ? "is-selected" : ""} key={label} onMouseEnter={() => setSelectedAction(index)} onClick={() => runAction({ label, detail, icon: Icon, ...action })}>
            <span className="slash-item-icon"><Icon size={18} /></span><span><strong>{label}</strong><small>{detail}</small></span>
          </button>
        )) : <div className="slash-empty">No blocks found</div>}
      </div>
    </div>
  ) : null;

  return (
    <div className="editor-frame">
      {!readOnly ? <BubbleMenu editor={editor} options={BUBBLE_OPTIONS} className="bubble-toolbar">
        <select aria-label="Text style" value={activeState.heading ? `h${activeState.heading}` : "text"} onChange={(event) => {
          const value = event.target.value;
          if (value === "text") editor.chain().focus().setParagraph().run();
          else editor.chain().focus().setHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 }).run();
        }}><option value="text">Text</option><option value="h1">Heading 1</option><option value="h2">Heading 2</option><option value="h3">Heading 3</option></select>
        <span className="bubble-divider" />
        <ToolButton label="Bold" active={activeState.bold} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={15} /></ToolButton>
        <ToolButton label="Italic" active={activeState.italic} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={15} /></ToolButton>
        <ToolButton label="Strikethrough" active={activeState.strike} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={15} /></ToolButton>
        <ToolButton label="Code" active={activeState.code} onClick={() => editor.chain().focus().toggleCode().run()}><Code2 size={15} /></ToolButton>
        <ToolButton label="Link" active={activeState.link} onClick={addLink}><Link2 size={15} /></ToolButton>
      </BubbleMenu> : null}

      {!readOnly ? <FloatingMenu editor={editor} options={FLOATING_OPTIONS} className="block-controls">
        <button type="button" title="Add block" aria-label="Add block" aria-expanded={menuOpen} onClick={toggleMenu}><Plus size={16} /></button>
        <button type="button" title="Block options" aria-label="Block options" aria-expanded={menuOpen} onClick={toggleMenu}><GripVertical size={16} /></button>
      </FloatingMenu> : null}

      {slashQuery !== null || menuOpen ? <div className="slash-menu-anchor" style={{ "--menu-top": `${menuPosition.top}px`, "--menu-left": `${menuPosition.left}px` } as CSSProperties}>{commandMenu}</div> : null}
      <EditorContent editor={editor} className="editor-content" />

      {!readOnly ? <div className="mobile-editor-toolbar" role="toolbar" aria-label="Editor tools">
        <ToolButton label="Insert block" onClick={toggleMenu}><Plus size={17} /></ToolButton>
        <ToolButton label="Bold" active={activeState.bold} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={16} /></ToolButton>
        <ToolButton label="Italic" active={activeState.italic} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={16} /></ToolButton>
        <ToolButton label="Link" active={activeState.link} onClick={addLink}><Link2 size={16} /></ToolButton>
        <ToolButton label="Undo" onClick={() => editor.chain().focus().undo().run()}><Undo2 size={16} /></ToolButton>
        <ToolButton label="Redo" onClick={() => editor.chain().focus().redo().run()}><Redo2 size={16} /></ToolButton>
      </div> : null}
    </div>
  );
}
