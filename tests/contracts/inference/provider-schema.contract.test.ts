// The two authored provider-row spellings and the level each feature key belongs to. A row states EITHER the flat
// spelling (one wire, one api set, one combined block) OR the routed one (the canonical server + `routes`), never
// both: a routed row that also states `wire`, `apis` or `serves` is refused, because dropping them is how a plugin
// installs a provider that serves nothing. The feature blocks stay strip mode (the stored-row read depends on it), so a
// feature key stated at the wrong level is split or dropped there, never refused.
// @subject packages/contracts/src/inference/provider-schema.ts

import { providerDefSchema, storedProviderDefSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const ROUTED = {
  id: "acme",
  label: "Acme",
  auth: "endpoint",
  catalog: "url",
  metered: false,
  routes: [{ wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] }],
} as const;

const FLAT = {
  id: "acme",
  label: "Acme",
  wire: "openai-compat",
  dialect: "openai-compatible",
  auth: "endpoint",
  apis: ["chat-completions"],
  catalog: "url",
  metered: false,
} as const;

test("either spelling parses into the canonical routed row", () => {
  expect(providerDefSchema.parse(ROUTED).routes).toHaveLength(1);
  const flat = providerDefSchema.parse(FLAT);
  expect(flat.routes[0]?.wire).toBe("openai-compat");
  expect(flat.routes[0]?.apis).toEqual(["chat-completions"]);
});

test("a routed row that also states the flat spelling is refused, not silently stripped", () => {
  // This is the shape a plugin installed while an invalid wire rode along unnoticed: the routed member refuses the
  // stray key, and the flat member must not accept the row either by dropping `routes`.
  expect(() => providerDefSchema.parse({ ...ROUTED, wire: "guest-backend" })).toThrow(/Unrecognized key/);
  expect(() => providerDefSchema.parse({ ...FLAT, routes: ROUTED.routes })).toThrow(/Unrecognized key/);
});

test("the document is strict, and the stored read stays tolerant", () => {
  // The document level refuses a stray key: a routed row carrying `wire` is the flat spelling half-written, and the
  // flat union member must not then accept it by dropping `routes`.
  expect(() => providerDefSchema.parse({ ...ROUTED, wire: "guest-backend" })).toThrow(/Unrecognized key/);
  expect(() => providerDefSchema.parse({ ...FLAT, routes: ROUTED.routes })).toThrow(/Unrecognized key/);
  // The BLOCKS stay strip mode, because this same schema is the stored-row read and an older release's row may carry a
  // field or a level this one no longer writes. That tolerance is deliberate, not an oversight: refusing it here would
  // make a stored row from the previous release unreadable at boot.
  expect(() => storedProviderDefSchema.parse({ ...ROUTED, features: { modelInfoApi: "deepseek", effort: "reasoning_effort" } })).not.toThrow();
});

test("a combined block stored on both levels reads back as the flat spelling's split, and an empty level is absent", () => {
  // Migration 0046 copies a flat row's whole block onto the row and its route; each level's parse keeps its own leaves.
  const combined = { modelInfoApi: "llama-cpp", requestTimeoutMs: 60_000, tokenizeApi: "llama-cpp", prefill: "continue-final-message" } as const;
  const stored = storedProviderDefSchema.parse({ ...ROUTED, features: combined, routes: [{ ...ROUTED.routes[0], features: combined }] });
  expect(stored).toEqual(providerDefSchema.parse({ ...FLAT, features: combined }));
  expect(stored.features).toEqual({ modelInfoApi: "llama-cpp", requestTimeoutMs: 60_000 });
  expect(stored.routes[0]?.features).toEqual({ tokenizeApi: "llama-cpp", prefill: "continue-final-message" });

  // A block that holds one level's leaves leaves the other level empty, and an empty level has no key: `{}` and no
  // block would otherwise hash as two definitions of one row.
  const apiOnly = { tokenizeApi: "vllm" } as const;
  const storedApiOnly = storedProviderDefSchema.parse({ ...ROUTED, features: apiOnly, routes: [{ ...ROUTED.routes[0], features: apiOnly }] });
  expect(JSON.stringify(storedApiOnly)).toBe(JSON.stringify(providerDefSchema.parse({ ...FLAT, features: apiOnly })));
  expect("features" in storedApiOnly).toBe(false);
  expect(JSON.stringify(providerDefSchema.parse({ ...ROUTED, features: {}, routes: [{ ...ROUTED.routes[0], features: {} }] }))).not.toContain("features");
});
