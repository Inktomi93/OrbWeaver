import type { createWiredChatGuards } from "@orb/server/domain/chat";
import { expectTypeOf, test } from "vitest";
import type { RequireHostOp } from "#server/ports/regex.needs.ts";
import type { RequireParticipantOp } from "#server/ports/tag.needs.ts";

type Guards = ReturnType<typeof createWiredChatGuards>;

test("wired admission ports retain the canonical void-returning contracts", () => {
  expectTypeOf<Guards["requireHost"]>().toEqualTypeOf<RequireHostOp>();
  expectTypeOf<Guards["requireParticipant"]>().toEqualTypeOf<RequireParticipantOp>();
});
