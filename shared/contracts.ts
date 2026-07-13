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

export type CollectionPropertyType = "text" | "number" | "date" | "select" | "checkbox" | "url";

export type CollectionViewType = "table" | "list" | "board";

export type CollectionValue = string | number | boolean | null;

export interface CollectionSelectOption {
  id: string;
  name: string;
}

export interface CollectionProperty {
  id: string;
  collectionId: string;
  name: string;
  type: CollectionPropertyType;
  options: CollectionSelectOption[];
  position: number;
}

export type CollectionFilterOperator = "equals" | "not_equals" | "contains" | "is_empty" | "is_not_empty";

export interface CollectionFilter {
  propertyId: string;
  operator: CollectionFilterOperator;
  value?: CollectionValue;
}

export interface CollectionSort {
  propertyId: string | "title" | "updatedAt";
  direction: "asc" | "desc";
}

export interface CollectionViewConfig {
  visiblePropertyIds: string[];
  groupPropertyId: string | null;
  filter: CollectionFilter | null;
  sort: CollectionSort | null;
}

export interface CollectionView {
  id: string;
  collectionId: string;
  name: string;
  type: CollectionViewType;
  config: CollectionViewConfig;
  position: number;
}

export interface CollectionSummary {
  id: string;
  name: string;
  description: string;
  rowCount: number;
  updatedAt: string;
}

export interface CollectionDetail extends CollectionSummary {
  properties: CollectionProperty[];
  views: CollectionView[];
}

export interface CollectionRow {
  id: string;
  collectionId: string;
  page: PageSummary;
  position: number;
  values: Record<string, CollectionValue>;
  updatedAt: string;
}

export interface CollectionRowsPage {
  rows: CollectionRow[];
  nextCursor: string | null;
}

export type WorkspaceRole = "owner" | "editor" | "viewer";

export type UserStatus = "active" | "disabled";

export interface CurrentUser {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  role: WorkspaceRole;
  status: UserStatus;
}

export interface SessionState {
  authenticated: boolean;
  /** Optional until the existing owner-passphrase backend is replaced. */
  bootstrapRequired?: boolean;
  /** Optional until the existing owner-passphrase backend is replaced. */
  user?: CurrentUser | null;
}

export type WorkspaceUseCase = "personal" | "work" | "school";

export interface WorkspaceState {
  initialized: boolean;
  name: string;
  useCase: WorkspaceUseCase | null;
}

export interface WorkspaceMember {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  email: string | null;
  role: WorkspaceRole;
  createdAt: string;
}

export type InvitationDelivery = "not_requested" | "not_configured" | "pending" | "sent" | "failed";

export interface WorkspaceInvitation {
  id: string;
  workspaceId: number;
  role: Exclude<WorkspaceRole, "owner">;
  deliveryEmail: string | null;
  deliveryStatus: InvitationDelivery;
  deliveryError: string | null;
  expiresAt: number;
  createdByUserId: string;
  createdAt: string;
  acceptedAt: number | null;
  revokedAt: number | null;
}

export interface InvitationPreview {
  workspaceName: string;
  role: Exclude<WorkspaceRole, "owner">;
  expiresAt: number;
  valid: boolean;
}

export interface CreateInvitationRequest {
  role: Exclude<WorkspaceRole, "owner">;
  deliveryEmail?: string;
  expiresAt: number;
}

export interface CreateInvitationResponse {
  invitation: WorkspaceInvitation;
  invitationToken: string;
}

export interface AcceptInvitationRequest {
  token: string;
  username?: string;
  displayName?: string;
  email?: string;
  password?: string;
}

export interface AcceptInvitationResponse {
  session: SessionState;
  membership: WorkspaceMember;
}

export interface ListWorkspaceMembersResponse {
  members: WorkspaceMember[];
}

export interface ListWorkspaceInvitationsResponse {
  invitations: WorkspaceInvitation[];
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
