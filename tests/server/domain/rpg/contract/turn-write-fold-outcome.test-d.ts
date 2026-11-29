// @subject packages/server/src/domain/rpg/contract/service.ts
// The flush reads what a fold lost (`suppressed`, `superseded`) and why it was dropped (`reason`); no arm names a head id.
import { expectTypeOf, test } from "vitest";
import type { HandEditResult, TurnWriteFoldOutcome } from "#server/domain/rpg/contract/service.ts";

test("no fold arm and no hand-edit success names a snapshot id nothing reads", () => {
  expectTypeOf<Extract<TurnWriteFoldOutcome, { kind: "head" }>>().toEqualTypeOf<{ readonly kind: "head" }>();
  expectTypeOf<Extract<TurnWriteFoldOutcome, { kind: "folded" }>>().toEqualTypeOf<{
    readonly kind: "folded";
    readonly suppressed: readonly string[];
    readonly superseded: readonly string[];
  }>();
  expectTypeOf<Extract<TurnWriteFoldOutcome, { kind: "refused" }>>().toEqualTypeOf<{ readonly kind: "refused"; readonly reason: string }>();
  expectTypeOf<Extract<TurnWriteFoldOutcome, { kind: "shadowed" }>>().toEqualTypeOf<{ readonly kind: "shadowed"; readonly reason: string }>();
  expectTypeOf<Extract<HandEditResult, { ok: true }>>().toEqualTypeOf<{ readonly ok: true }>();
});
