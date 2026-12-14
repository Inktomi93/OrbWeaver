// @subject packages/contracts/src/inference/modelled-knobs.ts
// @subject packages/server/src/domain/connection/substrate/modelled-knobs.ts
// A declared parameter is never an override, so a body key the planner or the route writes has an owner and the
// parameter is refused on it: the antislop allow list, the envelope the extended samplers ride in, and the cache and
// routing fields the route resolves. A key no one owns stays free.
import { ANTISLOP_FIELDS, ROUTE_BODY_KEY, SAMPLER_ENVELOPE_SPELLINGS, SAMPLER_ENVELOPES } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { paramKeyOwner } from "#server/domain/connection/substrate/modelled-knobs.ts";

const OWNED = [
  { what: "the antislop allow list", key: ANTISLOP_FIELDS.slopAllow },
  ...SAMPLER_ENVELOPES.map((envelope) => ({ what: `the ${envelope} envelope`, key: SAMPLER_ENVELOPE_SPELLINGS[envelope].key })),
  ...Object.entries(ROUTE_BODY_KEY).map(([name, key]) => ({ what: `the route's ${name}`, key })),
] as const;

test.for(OWNED)("a declared parameter named $key, $what, is refused for the planner that writes it", ({ key }) => {
  expect(paramKeyOwner(key, null)).toEqual({ kind: "planner" });
});

test("a body key nothing writes is free for a parameter", () => {
  expect(paramKeyOwner("tail_free_z", null)).toBeUndefined();
});
