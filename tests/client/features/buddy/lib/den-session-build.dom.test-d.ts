// A session's build is looked up by the session's branch id: another family's id, or an unparsed string, fails to compile.
import type { BuddyBranchId, BuddyDraftId } from "@orb/kit/ids";
import { expectTypeOf, test } from "vitest";
import { sessionBuild } from "#client/features/buddy/lib/den-model.ts";

declare const rows: Parameters<typeof sessionBuild>[0];
declare const branchId: BuddyBranchId;
declare const draftId: BuddyDraftId;
declare const raw: string;

test("the build lookup takes only a branch id", () => {
  sessionBuild(rows, branchId);
  expectTypeOf(sessionBuild).parameter(1).toEqualTypeOf<BuddyBranchId>();

  // @ts-expect-error -- a draft id is no branch id.
  sessionBuild(rows, draftId);
  // @ts-expect-error -- an unparsed string has proved nothing about its family.
  sessionBuild(rows, raw);
});
