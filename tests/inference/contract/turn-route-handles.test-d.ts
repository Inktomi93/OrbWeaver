// @subject packages/inference/src/contract/turn-route.ts
// @subject packages/inference/src/contract/words.ts
// @subject packages/inference/src/roles/turn-ask.ts
// A turn's route question, its route verdicts and its sent params are handles only their owners mint. The door takes
// only an ask a send family's builder minted, so a hand-built needs object, a spread of an ask and a copy of its public
// members are all refused; a spread of the door's answer is a plain object, so it cannot stand in for a `TurnRoute` with
// another connection in it; and a stated intent that still names word lists cannot be a request's params, so no send
// skips the one expansion its door probe weighed.
import type { UserIntent } from "@orb/contracts/preset";
import type { buddyTurnAsk, ChatRequest, chatTurnAsk, Resolved, SentIntent, TurnAsk, TurnRoute, turnRouteOf, WordFreeIntent } from "@orb/inference";
import { expectTypeOf, test } from "vitest";

/** What the door is asked with, read off its own signature. */
type DoorInput = Parameters<typeof turnRouteOf>[0];
/** What a chat turn's builder takes, read off its own signature. */
type ChatTurnIngredients = Parameters<typeof chatTurnAsk>[2];
/** The params the door asks with. */
type DoorParams = TurnAsk["params"];

declare const ask: TurnAsk;
declare const route: TurnRoute;
declare const other: Resolved<"chat">;
declare const stated: UserIntent;

test("a hand-built needs object is no door input, beside a connection or not", () => {
  const needs = { params: {}, tools: true, terminal: false, continues: false };
  expectTypeOf(needs).not.toExtend<DoorInput>();
  expectTypeOf({ connection: other, needs, params: {} }).not.toExtend<DoorInput>();
  // Control: a minted ask is the door's input.
  expectTypeOf(ask).toExtend<DoorInput>();
});

test("a spread of a minted ask with another connection is no ask", () => {
  // eslint-disable-next-line @typescript-eslint/no-misused-spread -- the spread that drops the class is the forgery this case proves the type refuses
  const forged = { ...ask, connection: other };
  expectTypeOf(forged).not.toExtend<DoorInput>();
});

test("an object literal holding every public member of an ask is no ask", () => {
  type Copied = { readonly [K in keyof TurnAsk]: TurnAsk[K] };
  expectTypeOf<Copied>().not.toExtend<TurnAsk>();
});

test("a chat turn's builder takes every ingredient the send states, so a preview cannot leave one out", () => {
  expectTypeOf<Omit<ChatTurnIngredients, "stops">>().not.toExtend<ChatTurnIngredients>();
  expectTypeOf<Omit<ChatTurnIngredients, "names">>().not.toExtend<ChatTurnIngredients>();
  expectTypeOf<Omit<ChatTurnIngredients, "breakers">>().not.toExtend<ChatTurnIngredients>();
  expectTypeOf<Omit<ChatTurnIngredients, "continues">>().not.toExtend<ChatTurnIngredients>();
  expectTypeOf<Omit<ChatTurnIngredients, "structured">>().not.toExtend<ChatTurnIngredients>();
});

test("a familiar turn's builder takes the cap and the carry rung its send states", () => {
  type Ingredients = Parameters<typeof buddyTurnAsk>[1];
  expectTypeOf<Omit<Ingredients, "maxOutputTokens">>().not.toExtend<Ingredients>();
  expectTypeOf<Omit<Ingredients, "carryReasoning">>().not.toExtend<Ingredients>();
});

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
