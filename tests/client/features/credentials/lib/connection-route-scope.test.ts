// @subject packages/client/src/features/credentials/lib/connection-route-scope.ts
// The connection editor's writes for one route touch that route's entry only. Extra body fields and the body pair land
// on the edited route and leave the other route's entry as stored, the headers stay on the connection's transport, an
// entry the user removes goes whole, and every block the editor writes parses through the declared schema. An entry
// for a route the row no longer offers is named as stale, and one the row offers is not. A model fact written through one
// route's view, as the limits step and the fact rows write it, keeps the server block and every route's entry.

import type { DeclaredCapability, DeclaredRouteKey } from "@orb/contracts/inference";
import { builtinProvider, declaredCapabilitySchema, declaredRouteKeySchema, declaredRouteOf, VLLM_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import {
  declaredFromRouteView,
  routeChoicesOf,
  routeDeclaredOf,
  routeTransportPatch,
  staleRouteEntriesOf,
  withoutRouteEntry,
  withRouteExtras,
} from "#client/features/credentials/lib/connection-route-scope.ts";

const CHAT: DeclaredRouteKey = { wire: WIRE.openaiCompat, api: "chat-completions", path: null };
const RESPONSES: DeclaredRouteKey = { wire: WIRE.openaiCompat, api: "responses", path: null };
const SERVER = { detectServer: false } as const;
const CHAT_ENTRY = { route: CHAT, extras: { seed: 1 } } as const;
const RESPONSES_ENTRY = { route: RESPONSES, extras: { seed: 2 }, transport: { excludeBody: ["user"] } } as const;
const STORED: DeclaredCapability = declaredCapabilitySchema.parse({ kind: "generation", server: SERVER, routes: [CHAT_ENTRY, RESPONSES_ENTRY] });
const HEADERS = { ["x-box"]: "lab" };

const vllm = (): NonNullable<ReturnType<typeof builtinProvider>> => {
  const row = builtinProvider(VLLM_PROVIDER_ID);
  if (row === undefined) {
    throw new Error("the vLLM row is shipped");
  }
  return row;
};

test("extra body fields are written for one route and the other route's entry stays as stored", () => {
  const written = declaredCapabilitySchema.parse(withRouteExtras(STORED, CHAT, { ["top_k"]: 40 }));
  expect(declaredRouteOf(written, CHAT)?.extras).toStrictEqual({ ["top_k"]: 40 });
  expect(declaredRouteOf(written, RESPONSES)).toStrictEqual(RESPONSES_ENTRY);
  expect(written.server).toStrictEqual(SERVER);
  // Clearing the only statement of an entry drops the entry, and a block that states nothing is no block.
  const cleared = withRouteExtras(declaredCapabilitySchema.parse({ routes: [{ route: CHAT, extras: { seed: 1 } }] }), CHAT, null);
  expect(cleared).toBeNull();
});

test("a shaping edit keeps the headers on the connection and puts the body pair on the edited route only", () => {
  const { transport, declared } = routeTransportPatch(STORED, CHAT, { headers: HEADERS, includeBody: { seed: 7 }, excludeBody: ["top_p"] });
  expect(transport).toStrictEqual({ headers: HEADERS });
  const written = declaredCapabilitySchema.parse(declared);
  expect(declaredRouteOf(written, CHAT)).toStrictEqual({ route: CHAT, extras: { seed: 1 }, transport: { includeBody: { seed: 7 }, excludeBody: ["top_p"] } });
  expect(declaredRouteOf(written, RESPONSES)).toStrictEqual(RESPONSES_ENTRY);
  // An edit that clears the body pair removes it from the route and leaves its other statements.
  const unshaped = routeTransportPatch(STORED, RESPONSES, { headers: HEADERS });
  expect(declaredRouteOf(unshaped.declared, RESPONSES)).toStrictEqual({ route: RESPONSES, extras: { seed: 2 } });
});

test("an entry for a route the row does not offer is named stale and removed whole", () => {
  const gone = { route: declaredRouteKeySchema.parse({ wire: "openai-compat", api: "chat-completions", path: "/beta" }), extras: { seed: 3 } };
  const stored = declaredCapabilitySchema.parse({ ...STORED, routes: [...(STORED.routes ?? []), gone] });
  const choices = routeChoicesOf(vllm(), CHAT, null);
  expect(staleRouteEntriesOf(stored, choices).map((entry) => entry.key)).toStrictEqual([gone.route]);
  // The control: the row's own routes are choices, not stale.
  expect(staleRouteEntriesOf(STORED, choices)).toStrictEqual([]);
  const removed = withoutRouteEntry(stored, gone.route);
  expect(removed).toStrictEqual(STORED);
});

test("a model fact written through one route's view keeps the server block and every route's entry", () => {
  const view = routeDeclaredOf(STORED, CHAT);
  // The control: the view itself carries no entries, so writing it back raw would drop every route's statements.
  expect(view).not.toHaveProperty("routes");
  const written = declaredCapabilitySchema.parse(declaredFromRouteView(STORED, CHAT, { ...view, generation: { context: { window: 4096 } } }));
  const { routes, ...shared } = written;
  expect(shared).toStrictEqual({ kind: "generation", server: SERVER, generation: { context: { window: 4096 } } });
  // Entry order carries nothing: the fold finds an entry by its key.
  expect(routes).toHaveLength(2);
  expect(declaredRouteOf(written, CHAT)).toStrictEqual(CHAT_ENTRY);
  expect(declaredRouteOf(written, RESPONSES)).toStrictEqual(RESPONSES_ENTRY);
});
