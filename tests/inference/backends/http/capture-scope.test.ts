// @subject packages/inference/src/backends/http/capture-scope.ts
// A scoped capture spends its budget in turns, not sends: a retry or a replay of a counted turn rides free, a turn of
// the budget's own target spends one, and nothing outside the target is ever admitted. The route and connection members
// are the ones a capability cell matches by (`identity/route-key.ts`).

import type { RouteKey } from "@orb/contracts/inference";
import { declaredPathSchema, OPENAI_PROVIDER_ID, providerIdSchema, WIRE } from "@orb/contracts/inference";
import type { InferenceTurnId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createWireCaptureScope } from "#inference/backends/http/capture-scope.ts";

type WireCaptureSend = Parameters<ReturnType<typeof createWireCaptureScope>["admits"]>[0];

const ids = createSeededIds();
const CONNECTION = ids.typeId(ID_PREFIX.userConnection);
const OTHER_CONNECTION = ids.typeId(ID_PREFIX.userConnection);
const TURN_1 = ids.typeId(ID_PREFIX.inferenceTurn);
const TURN_2 = ids.typeId(ID_PREFIX.inferenceTurn);
const TURN_3 = ids.typeId(ID_PREFIX.inferenceTurn);
const TURN_4 = ids.typeId(ID_PREFIX.inferenceTurn);

const ANTHROPIC: RouteKey = {
  provider: providerIdSchema.parse("anthropic"),
  wire: WIRE.anthropicMessages,
  api: "anthropic-messages",
  path: null,
  nativeChat: null,
  samplerEnvelope: null,
};
const OPENAI: RouteKey = {
  provider: providerIdSchema.parse(OPENAI_PROVIDER_ID),
  wire: WIRE.openaiCompat,
  api: "chat-completions",
  path: null,
  nativeChat: null,
  samplerEnvelope: null,
};

function send(route: RouteKey, turnId: InferenceTurnId | undefined, connectionId = CONNECTION): WireCaptureSend {
  return { route, connectionId, turnId };
}

test("a scope with nothing armed admits no send", () => {
  const scope = createWireCaptureScope();
  expect(scope.admits(send(ANTHROPIC, TURN_1))).toBe(false);
  // The control: the same scope, armed for that route, admits the same send.
  scope.arm({ route: { wire: WIRE.anthropicMessages } }, 1);
  expect(scope.admits(send(ANTHROPIC, TURN_2))).toBe(true);
});

test("a route target admits its route for the armed number of turns and no other route", () => {
  const scope = createWireCaptureScope();
  scope.arm({ route: { wire: WIRE.anthropicMessages } }, 2);
  expect(scope.admits(send(ANTHROPIC, TURN_1)), "the first turn").toBe(true);
  expect(scope.admits(send(OPENAI, TURN_2)), "another route's turn").toBe(false);
  expect(scope.admits(send(ANTHROPIC, TURN_3)), "the second turn").toBe(true);
  expect(scope.admits(send(ANTHROPIC, TURN_4)), "past the budget").toBe(false);
});

test("a route target that names a path admits that path of its api and not the same api on another path", () => {
  const beta: RouteKey = { ...OPENAI, path: declaredPathSchema.parse("/beta") };
  const onBeta = createWireCaptureScope();
  onBeta.arm({ route: { api: "chat-completions", path: beta.path } }, 2);
  expect(onBeta.admits(send(OPENAI, TURN_1)), "the base path").toBe(false);
  expect(onBeta.admits(send(beta, TURN_2)), "the named path").toBe(true);
  // A `null` path is a route that states none: the base, never the beta path.
  const onBase = createWireCaptureScope();
  onBase.arm({ route: { api: "chat-completions", path: null } }, 2);
  expect(onBase.admits(send(beta, TURN_1)), "the beta path").toBe(false);
  expect(onBase.admits(send(OPENAI, TURN_2)), "the base path").toBe(true);
});

test("a second send of a counted turn rides free past the budget, while the spent target leaves the armed list", () => {
  const scope = createWireCaptureScope();
  scope.arm({ route: { wire: WIRE.anthropicMessages } }, 1);
  expect(scope.admits(send(ANTHROPIC, TURN_1))).toBe(true);
  expect(scope.armed()).toEqual([]);
  expect(scope.admits(send(ANTHROPIC, TURN_1)), "the retry of the counted turn").toBe(true);
  expect(scope.admits(send(ANTHROPIC, TURN_2)), "a new turn finds the budget spent").toBe(false);
});

test("the next arm drops a spent target, so its last turn no longer rides", () => {
  const scope = createWireCaptureScope();
  scope.arm({ route: { wire: WIRE.anthropicMessages } }, 1);
  expect(scope.admits(send(ANTHROPIC, TURN_1))).toBe(true);
  // The control: before the next arm, the spent target still takes its own turn's retry.
  expect(scope.admits(send(ANTHROPIC, TURN_1))).toBe(true);
  scope.arm({ route: { wire: WIRE.openaiCompat } }, 1);
  expect(scope.admits(send(ANTHROPIC, TURN_1)), "the spent target is gone").toBe(false);
  expect(scope.armed()).toEqual([{ target: { route: { wire: "openai-compat" } }, remaining: 1 }]);
});

test("a call with no turn id of its own spends one turn each", () => {
  const scope = createWireCaptureScope();
  scope.arm({ route: { wire: WIRE.openaiCompat } }, 2);
  expect(scope.admits(send(OPENAI, undefined))).toBe(true);
  expect(scope.admits(send(OPENAI, undefined))).toBe(true);
  expect(scope.admits(send(OPENAI, undefined))).toBe(false);
});

test("a connection target admits that connection's sends on every route and no other connection's", () => {
  const scope = createWireCaptureScope();
  scope.arm({ connectionId: CONNECTION }, 5);
  expect(scope.admits(send(OPENAI, TURN_1, CONNECTION))).toBe(true);
  expect(scope.admits(send(ANTHROPIC, TURN_2, CONNECTION))).toBe(true);
  expect(scope.admits(send(OPENAI, TURN_3, OTHER_CONNECTION))).toBe(false);
});

test("disarming stops every target", () => {
  const scope = createWireCaptureScope();
  scope.arm({ route: { wire: WIRE.openaiCompat } }, 3);
  expect(scope.admits(send(OPENAI, TURN_1)), "armed").toBe(true);
  scope.disarm();
  expect(scope.admits(send(OPENAI, TURN_2))).toBe(false);
  expect(scope.armed()).toEqual([]);
});

test.each([0, -1, 1.5, Number.NaN])("arming for %s turns is refused", (turns) => {
  expect(() => createWireCaptureScope().arm({ route: { wire: WIRE.openaiCompat } }, turns)).toThrow(/whole number of turns of at least 1/u);
});
