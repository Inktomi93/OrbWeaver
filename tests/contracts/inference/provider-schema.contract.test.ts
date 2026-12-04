// The two authored provider-row spellings and the level each feature key belongs to. A row states EITHER the flat
// spelling (one wire, one api set, one combined block) OR the routed one (the canonical server + `routes`), never
// both, and a feature key stated at the wrong level is refused rather than stripped: silently dropping the quarter a
// row got wrong is how a plugin installs a provider that serves nothing.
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
