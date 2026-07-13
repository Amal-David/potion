import { describe, expect, expectTypeOf, it } from "vitest";
import {
  EMPTY_DOCUMENT,
  type CollectionProperty,
  type CollectionRow,
  type CollectionView,
  type CurrentUser,
  type SessionState,
  type WorkspaceInvitation,
} from "./contracts";

describe("shared document contract", () => {
  it("starts with an editable paragraph so a new page is never blank", () => {
    expect(EMPTY_DOCUMENT).toEqual({
      type: "doc",
      content: [{ type: "paragraph" }],
    });
  });
});

describe("shared collaboration contracts", () => {
  it("keeps the pre-collaboration session payload valid while allowing identity details", () => {
    expectTypeOf<{ authenticated: boolean }>().toMatchTypeOf<SessionState>();
    expectTypeOf<SessionState>().toMatchTypeOf<{ authenticated: boolean; user?: CurrentUser | null }>();
  });

  it("does not permit owner invitations", () => {
    expectTypeOf<WorkspaceInvitation["role"]>().toEqualTypeOf<"editor" | "viewer">();
  });
});

describe("shared collection contracts", () => {
  it("limits properties and views to the first V2 collection slice", () => {
    expectTypeOf<CollectionProperty["type"]>().toEqualTypeOf<"text" | "number" | "date" | "select" | "checkbox" | "url">();
    expectTypeOf<CollectionView["type"]>().toEqualTypeOf<"table" | "list" | "board">();
  });

  it("keeps collection row values scalar and keyed by property id", () => {
    expectTypeOf<CollectionRow["values"]>().toEqualTypeOf<Record<string, string | number | boolean | null>>();
  });
});
