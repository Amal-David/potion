import { describe, expect, expectTypeOf, it } from "vitest";
import { EMPTY_DOCUMENT, type CurrentUser, type SessionState, type WorkspaceInvitation } from "./contracts";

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
