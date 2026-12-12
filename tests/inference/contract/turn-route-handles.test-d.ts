// @subject packages/inference/src/contract/turn-route.ts
// @subject packages/inference/src/contract/words.ts
// A turn's route verdicts and its sent params are handles only their owners mint. A spread of the door's answer is a
// plain object, so it cannot stand in for a `TurnRoute` with another connection in it; and a stated intent that still
// names word lists cannot be a request's params, so no send skips the one expansion its door probe weighed.
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatRequest, Resolved, SentIntent, TurnRoute, turnRouteOf, WordFreeIntent } from "@orb/inference";
import { expectTypeOf, test } from "vitest";

/** The params the door asks with, read off its own signature. */
type DoorParams = Parameters<typeof turnRouteOf>[1]["params"];

declare const route: TurnRoute;
declare const other: Resolved<"chat">;
declare const stated: UserIntent;

test("a spread of the door's answer with another connection is no turn route", () => {
  // eslint-disable-next-line @typescript-eslint/no-misused-spread -- the spread that drops the class is the forgery this case proves the type refuses
  const forged = { ...route, connection: other };
  expectTypeOf(forged).not.toExtend<TurnRoute>();
  // Control: the door's own answer is one.
  expectTypeOf(route).toExtend<TurnRoute>();
});

test("an object literal holding every public fact of a turn route is no turn route", () => {
  type Copied = { readonly [K in keyof TurnRoute]: TurnRoute[K] };
  expectTypeOf<Copied>().not.toExtend<TurnRoute>();
});

test("a stated intent that may name word lists is no request's params and no door probe's", () => {
  expectTypeOf(stated).not.toExtend<ChatRequest["params"]>();
  expectTypeOf(stated).not.toExtend<DoorParams>();
  expectTypeOf(stated).not.toExtend<SentIntent>();
  // Control: an intent with no word fields needs no expansion and is sendable as it is.
  expectTypeOf<WordFreeIntent>().toExtend<ChatRequest["params"]>();
  expectTypeOf<WordFreeIntent>().toExtend<DoorParams>();
});
