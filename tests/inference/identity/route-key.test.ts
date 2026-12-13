// @subject packages/inference/src/identity/route-key.ts
// A route key read before a route is chosen is built from the row's folded features, so it names what the resolver
// will key the same route as: an unstated `nativeChat` is `"none"`, never `null`. A curated cell that matches
// `nativeChat: "none"` is then reachable through that key, and `routeMatches` compares every member the key carries.
import type { ProviderDef, RouteKey } from "@orb/contracts/inference";
import { builtinProvider, declaredPathSchema, modelIdSchema, providerIdSchema, routeKeysOf, WIRE } from "@orb/contracts/inference";
import { makeProviderRow, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { curatedRows } from "#inference/capability/sources/curated/loader.ts";
import { routeMatches } from "#inference/identity/route-key.ts";

const MODEL = modelIdSchema.parse("vendor/plain-model");
const OLLAMA_ID = "ollama";

/** The row Ollama's curated cells name by id, with the native route unstated: what an authored or older Ollama row is. */
function ollamaWithoutNativeChat(): ProviderDef {
  return makeProviderRow(OLLAMA_ID);
}

test("an unstated nativeChat keys as none before a route is chosen, and a stated one is kept", () => {
  const [unstated] = routeKeysOf(ollamaWithoutNativeChat());
  expect(unstated?.nativeChat).toBe("none");

  // Control: the shipped Ollama row states its native route on chat-completions, and the fold leaves it alone.
  const [stated, responses] = routeKeysOf(present(builtinProvider(providerIdSchema.parse(OLLAMA_ID))));
  expect(stated?.nativeChat).toBe("ollama");
  // Its Responses route states none, so it takes the protocol default like the resolver does.
  expect(responses?.nativeChat).toBe("none");
});

test("a curated cell that matches nativeChat none is read under the key a row's routes carry", () => {
  const [route] = routeKeysOf(ollamaWithoutNativeChat());
  const under = (key: RouteKey): readonly string[] =>
    curatedRows({ model: MODEL, route: key }).flatMap((row) => (row.generation?.routeSamplingDefaults === undefined ? [] : ["none-cell"]));

  expect(under(present(route))).toEqual(["none-cell"]);
  // Control: the same route keyed with its `nativeChat` unstated reads no such cell, which is the key a route read before this fold.
  expect(under({ ...present(route), nativeChat: null })).toEqual([]);
});

const ROUTE: RouteKey = {
  provider: providerIdSchema.parse("ollama"),
  wire: WIRE.openaiCompat,
  api: "chat-completions",
  path: null,
  nativeChat: "none",
  samplerEnvelope: null,
};

/** One case per route member, so a member added to the key without a case fails `tsc`. Each names that member alone and
 *  pairs it with a route that differs in it: the cell holds on `ROUTE` and fails on its twin. */
const MEMBER_CASES: { readonly [Member in keyof RouteKey]: { readonly match: Parameters<typeof routeMatches>[0]; readonly twin: RouteKey } } = {
  provider: { match: { provider: ROUTE.provider }, twin: { ...ROUTE, provider: providerIdSchema.parse("lm-studio") } },
  wire: { match: { wire: ROUTE.wire }, twin: { ...ROUTE, wire: WIRE.anthropicMessages } },
  api: { match: { api: ROUTE.api }, twin: { ...ROUTE, api: "responses" } },
  path: { match: { path: ROUTE.path }, twin: { ...ROUTE, path: declaredPathSchema.parse("/other") } },
  nativeChat: { match: { nativeChat: ROUTE.nativeChat }, twin: { ...ROUTE, nativeChat: "ollama" } },
  samplerEnvelope: { match: { samplerEnvelope: ROUTE.samplerEnvelope }, twin: { ...ROUTE, samplerEnvelope: "vllm-xargs" } },
};

test.each(Object.entries(MEMBER_CASES))("a cell naming only %s holds on the route that states it and fails on one that differs", (_member, { match, twin }) => {
  expect(routeMatches(match, ROUTE)).toBe(true);
  expect(routeMatches(match, twin)).toBe(false);
});
