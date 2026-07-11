export type JsonObject = Record<string, unknown>;

export interface BlockNode {
  type: string;
  attrs?: JsonObject;
  content?: BlockNode[];
  marks?: Array<{ type: string; attrs?: JsonObject }>;
  text?: string;
}

export interface BlockDocument {
  type: "doc";
  content: BlockNode[];
}

export interface PageSummary {
  id: string;
  parentId: string | null;
  title: string;
  slug: string;
  icon: string | null;
  position: number;
  isArchived: boolean;
  isPublished: boolean;
  updatedAt: string;
}

export interface PageDetail extends PageSummary {
  document: BlockDocument;
  revision: number;
  publicUrl: string | null;
}

export interface SessionState {
  authenticated: boolean;
}

export type WorkspaceUseCase = "personal" | "work" | "school";

export interface WorkspaceState {
  initialized: boolean;
  name: string;
  useCase: WorkspaceUseCase | null;
}

export interface ApiError {
  error: {
    code: string;
    message: string;
  };
}

export const EMPTY_DOCUMENT: BlockDocument = {
  type: "doc",
  content: [{ type: "paragraph" }],
};
