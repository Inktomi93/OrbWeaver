// Every caller-side binding actor kind has its arm in `bindingActorSchema`, and no arm names another kind, so a kind added
// to `BINDING_ACTOR_KINDS` fails here until it has an arm or is the `user` default.
// @subject packages/contracts/src/inference/connection-ref.ts
import type { BindingActor, BindingActorKind } from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";

test("the binding actor arms are exactly the kinds a caller names", () => {
  expectTypeOf<BindingActor["kind"]>().toEqualTypeOf<Exclude<BindingActorKind, "user">>();
});
