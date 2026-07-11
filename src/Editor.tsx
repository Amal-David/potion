import { useEffect, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import {
  Bold,
  CheckSquare,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  MoreHorizontal,
  Quote,
  Redo2,
  SquareCode,
  Strikethrough,
  Undo2,
} from "lucide-react";
import type { BlockDocument } from "../shared/contracts";
import { serializeEditorJson } from "./document";

interface EditorProps {
  document: BlockDocument;
  onChange: (document: BlockDocument) => void;
  readOnly?: boolean;
}

type InsertAction = {
  label: string;
  icon: typeof Heading1;
  run: (editor: NonNullable<ReturnType<typeof useEditor>>) => void;
};

function ToolbarButton({
  label,
  onClick,
  active = false,
  disabled = false,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`editor-tool${active ? " is-active" : ""}`}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

export function BlockEditor({ document, onChange, readOnly = false }: EditorProps) {
  const [insertOpen, setInsertOpen] = useState(false);
  const editor = useEditor({
    immediatelyRender: false,
    editable: !readOnly,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: { rel: "noopener noreferrer" },
      }),
      Image.configure({
        allowBase64: false,
        HTMLAttributes: { class: "editor-image" },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: "Start writing" }),
    ],
    content: document,
    onUpdate: ({ editor: currentEditor }) => {
      onChange(serializeEditorJson(currentEditor.getJSON()));
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly);
    const currentDocument = serializeEditorJson(editor.getJSON());
    if (JSON.stringify(currentDocument) !== JSON.stringify(document)) {
      editor.commands.setContent(document, { emitUpdate: false });
    }
  }, [document, editor, readOnly]);

  if (!editor) {
    return <div className="editor-loading" aria-label="Loading editor" />;
  }

  const addLink = () => {
    const url = window.prompt("Paste a URL");
    if (!url) return;
    editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
  };

  const addImage = () => {
    const url = window.prompt("Paste an image URL");
    if (!url) return;
    editor.chain().focus().setImage({ src: url, alt: "" }).run();
  };

  const insertActions: InsertAction[] = [
    { label: "Heading 1", icon: Heading1, run: (current) => current.chain().focus().toggleHeading({ level: 1 }).run() },
    { label: "Heading 2", icon: Heading2, run: (current) => current.chain().focus().toggleHeading({ level: 2 }).run() },
    { label: "Heading 3", icon: Heading3, run: (current) => current.chain().focus().toggleHeading({ level: 3 }).run() },
    { label: "Bulleted list", icon: List, run: (current) => current.chain().focus().toggleBulletList().run() },
    { label: "Numbered list", icon: ListOrdered, run: (current) => current.chain().focus().toggleOrderedList().run() },
    { label: "Task list", icon: CheckSquare, run: (current) => current.chain().focus().toggleTaskList().run() },
    { label: "Quote", icon: Quote, run: (current) => current.chain().focus().toggleBlockquote().run() },
    { label: "Code block", icon: SquareCode, run: (current) => current.chain().focus().toggleCodeBlock().run() },
    { label: "Divider", icon: Minus, run: (current) => current.chain().focus().setHorizontalRule().run() },
    { label: "Remote image", icon: ImagePlus, run: () => addImage() },
  ];

  return (
    <div className="editor-frame">
      {!readOnly && (
        <div className="editor-toolbar" role="toolbar" aria-label="Editor formatting">
          <div className="toolbar-group">
            <select
              className="block-style-select"
              aria-label="Block style"
              value={
                editor.isActive("heading", { level: 1 })
                  ? "heading-1"
                  : editor.isActive("heading", { level: 2 })
                    ? "heading-2"
                    : editor.isActive("heading", { level: 3 })
                      ? "heading-3"
                      : "paragraph"
              }
              onChange={(event) => {
                const value = event.target.value;
                if (value === "paragraph") editor.chain().focus().setParagraph().run();
                if (value === "heading-1") editor.chain().focus().toggleHeading({ level: 1 }).run();
                if (value === "heading-2") editor.chain().focus().toggleHeading({ level: 2 }).run();
                if (value === "heading-3") editor.chain().focus().toggleHeading({ level: 3 }).run();
              }}
            >
              <option value="paragraph">Text</option>
              <option value="heading-1">Heading 1</option>
              <option value="heading-2">Heading 2</option>
              <option value="heading-3">Heading 3</option>
            </select>
            <ToolbarButton label="Bold" onClick={() => editor.chain().focus().toggleBold().run()} active={editor.isActive("bold")}>
              <Bold size={15} />
            </ToolbarButton>
            <ToolbarButton label="Italic" onClick={() => editor.chain().focus().toggleItalic().run()} active={editor.isActive("italic")}>
              <Italic size={15} />
            </ToolbarButton>
            <ToolbarButton label="Strikethrough" onClick={() => editor.chain().focus().toggleStrike().run()} active={editor.isActive("strike")}>
              <Strikethrough size={15} />
            </ToolbarButton>
            <ToolbarButton label="Inline code" onClick={() => editor.chain().focus().toggleCode().run()} active={editor.isActive("code")}>
              <Code2 size={15} />
            </ToolbarButton>
            <ToolbarButton label="Link" onClick={addLink} active={editor.isActive("link")}>
              <Link2 size={15} />
            </ToolbarButton>
          </div>
          <div className="toolbar-group toolbar-group-end">
            <div className="insert-menu">
              <button
                type="button"
                className="insert-button"
                aria-expanded={insertOpen}
                aria-haspopup="menu"
                onClick={() => setInsertOpen((open) => !open)}
              >
                <MoreHorizontal size={16} />
                <span>Insert</span>
              </button>
              {insertOpen && (
                <div className="insert-popover" role="menu">
                  {insertActions.map(({ label, icon: Icon, run }) => (
                    <button
                      type="button"
                      role="menuitem"
                      key={label}
                      onClick={() => {
                        run(editor);
                        setInsertOpen(false);
                      }}
                    >
                      <Icon size={15} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <ToolbarButton label="Undo" onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()}>
              <Undo2 size={15} />
            </ToolbarButton>
            <ToolbarButton label="Redo" onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()}>
              <Redo2 size={15} />
            </ToolbarButton>
          </div>
        </div>
      )}
      <EditorContent editor={editor} className="editor-content" />
    </div>
  );
}
