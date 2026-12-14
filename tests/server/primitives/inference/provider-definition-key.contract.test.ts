// A provider definition's identity is its content, not the order an author wrote a record's keys in: a plugin release
// that only reorders `samplerKeys` is the same provider, so an owner's claim on it still holds at activation. Route and
// list order stay part of the definition, and a changed spelling is a different provider.
// @subject packages/server/src/primitives/inference/index.ts

import type { ChatApi, ProviderDefInput, SamplerKnob } from "@orb/contracts/inference";
import { DIALECT, providerDefSchema, WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { providerDefinitionKey } from "#server/primitives/inference/index.ts";

function routedWith(samplerKeys: Partial<Record<SamplerKnob, string>>, apis: ChatApi[] = ["chat-completions", "responses"]): ProviderDefInput {
  return {
    id: "acme",
    label: "Acme",
    auth: "endpoint",
    catalog: "url",
    metered: false,
    routes: [{ wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis, features: { samplerKeys } }],
  };
}

const keyOf = (input: ProviderDefInput): string => providerDefinitionKey(providerDefSchema.parse(input));

test("two definitions that differ only in a record leaf's key order have one key", () => {
  const written = providerDefSchema.parse(routedWith({ topK: "k", minP: "m" }));
  // The control: the parse kept the author's order, so the two inputs reach the key differently ordered.
  expect(Object.keys(written.routes[0]?.features?.samplerKeys ?? {})).toEqual(["topK", "minP"]);
  expect(keyOf(routedWith({ minP: "m", topK: "k" }))).toBe(keyOf(routedWith({ topK: "k", minP: "m" })));
});

test("a changed spelling and a reordered list are each a different definition", () => {
  const base = keyOf(routedWith({ topK: "k", minP: "m" }));
  expect(keyOf(routedWith({ topK: "top_k", minP: "m" }))).not.toBe(base);
  expect(keyOf(routedWith({ topK: "k", minP: "m" }, ["responses", "chat-completions"]))).not.toBe(base);
});
