// The wire carries the reset moment of a rate-limited provider failure beside its reason, and only that failure's; and
// for a turn no route composes, the routes and the collided rows as data under the fixed line, never the planner's
// sentence and never the connection's id; and for a turn the server refused for a fact about itself, that fact, which the
// client reads back whole.
// @subject packages/server/src/transport/trpc/error-mapping.ts
// @subject packages/server/src/transport/trpc/trpc.ts

import { PROVIDER_FAILURE_REASON_PREFIX, RATE_LIMIT_RESETS_AT_DETAIL_KEY } from "@orb/contracts/chat";
import type { ServerFactFix } from "@orb/contracts/inference";
import { IMAGE_REFUSAL_DETAIL_KEY, SERVER_FACT_DETAIL_KEYS, UNCOMPOSABLE_DETAIL_KEYS } from "@orb/contracts/inference";
import { ownText, ProviderError } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { appRouter, classifyDomainError } from "@orb/server/transport/trpc";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { serverFactOf } from "#client/features/chat/lib/server-fact.ts";
import { UNCOMPOSABLE_FAILURE_REASON } from "#contracts/chat/bus.ts";

const RESETS_AT = 1_900_000_000_000;
// tRPC's JSON-RPC code for TOO_MANY_REQUESTS and its HTTP status, the numbers the error shape carries.
const TOO_MANY_REQUESTS_RPC_CODE = -32_029;

/** What the production error formatter puts on the wire for a failure the classifier maps. */
function wireDataOf(failure: ProviderError): { readonly message: string; readonly reason: string | undefined; readonly detail: unknown } {
  const mapped = present(classifyDomainError(failure));
  const { data } = appRouter._def._config.errorFormatter({
    error: mapped,
    type: "unknown",
    path: "chat.generate",
    input: undefined,
    ctx: undefined,
    shape: { message: mapped.message, code: TOO_MANY_REQUESTS_RPC_CODE, data: { code: mapped.code, httpStatus: HTTP_STATUS.tooManyRequests } },
  });
  return { message: mapped.message, reason: data.reason, detail: data.detail };
}

test("a rate-limited provider failure rides its reason and the reset moment the provider stated", () => {
  const failure = new ProviderError({ kind: "rate_limit", retryable: true, message: ownText`slow down`, resetsAt: RESETS_AT });
  expect(wireDataOf(failure)).toMatchObject({
    reason: `${PROVIDER_FAILURE_REASON_PREFIX}rate_limit`,
    detail: { [RATE_LIMIT_RESETS_AT_DETAIL_KEY]: RESETS_AT },
  });
});

test("a rate limit that states no reset, and a failure of another kind, carry no reset detail", () => {
  const unstated = new ProviderError({ kind: "rate_limit", retryable: true, message: ownText`slow down` });
  const rejected = new ProviderError({ kind: "auth_failed", retryable: false, message: ownText`bad key`, resetsAt: RESETS_AT });
  expect(wireDataOf(unstated).detail).toBeUndefined();
  expect(wireDataOf(rejected).detail).toBeUndefined();
});

test("an uncomposable turn rides its routes and rows as data, under a fixed line instead of the planner's sentence", () => {
  const planner = "openrouter chat (model), pinned to chat-completions: this turn's axes collide on this route";
  const offered = new ProviderError({
    kind: "uncomposable",
    retryable: false,
    message: ownText`${planner}`,
    uncomposable: { pinned: "chat-completions", auto: "responses", conflicts: ["reasoning-forbids-tools", "tools-uncarried-required"] },
  });
  const nowhere = new ProviderError({
    kind: "uncomposable",
    retryable: false,
    message: ownText`${planner}`,
    uncomposable: { pinned: "chat-completions", auto: null, conflicts: [] },
  });
  const wire = wireDataOf(offered);
  expect(wire.reason).toBe(UNCOMPOSABLE_FAILURE_REASON);
  expect(wire.detail).toEqual({
    [UNCOMPOSABLE_DETAIL_KEYS.pinned]: "chat-completions",
    [UNCOMPOSABLE_DETAIL_KEYS.auto]: "responses",
    [UNCOMPOSABLE_DETAIL_KEYS.conflicts]: "reasoning-forbids-tools,tools-uncarried-required",
  });
  expect(wire.message).not.toContain("pinned to");
  // An absent route and an empty row list ride no key at all.
  expect(wireDataOf(nowhere).detail).toEqual({ [UNCOMPOSABLE_DETAIL_KEYS.pinned]: "chat-completions" });
});

test("a refused image request rides the rules it broke as data, each once, and an invalid failure with none rides no detail", () => {
  const refused = new ProviderError({
    kind: "invalid",
    retryable: false,
    message: ownText`image-model takes no 3:2 aspect ratio; it takes 1:1, 16:9. the route cannot carry a mask`,
    imageRefusals: [
      { cause: "ratio-unlisted", message: ownText`image-model takes no 3:2 aspect ratio; it takes 1:1, 16:9` },
      { cause: "feature-refused", message: ownText`the route cannot carry a mask` },
      { cause: "feature-refused", message: ownText`the route cannot carry a seed` },
    ],
  });
  expect(wireDataOf(refused).detail).toEqual({ [IMAGE_REFUSAL_DETAIL_KEY]: "ratio-unlisted,feature-refused" });
  expect(wireDataOf(new ProviderError({ kind: "invalid", retryable: false, message: ownText`bad body` })).detail).toBeUndefined();
});

test.for([
  { kind: "sampler", knob: "topK" },
  { kind: "parallel-control" },
  { kind: "tools-off" },
  { kind: "roles", floor: "semi-strict" },
] as const satisfies readonly ServerFactFix[])("a refused server fact rides as data and reads back as the same fix: %o", (fact) => {
  const wire = wireDataOf(new ProviderError({ kind: "invalid", retryable: false, message: ownText`the server refused it`, serverFact: fact }));
  expect(wire.detail).toMatchObject({ [SERVER_FACT_DETAIL_KEYS.kind]: fact.kind });
  const { detail } = wire;
  const read = serverFactOf((key) => {
    const value: unknown = typeof detail === "object" && detail !== null ? Reflect.get(detail, key) : undefined;
    return typeof value === "string" ? value : null;
  });
  expect(read).toEqual(fact);
});
