// @subject packages/contracts/src/inference/server-fact.ts
// @subject packages/client/src/features/chat/lib/server-fact.ts
// @subject packages/inference/src/plan/server-fact.ts
// @subject packages/server/src/domain/connection/substrate/server-fact.ts
// A refused field names a sampler only under the key this server reads it by, a detail value outside the vocabulary
// offers no fix, and a fix the connection already states (or cannot take) writes nothing.

import type { DeclaredCapability, GenerationCapability } from "@orb/contracts/inference";
import { DEFAULT_SAMPLER_KEYS, SERVER_FACT_DETAIL_KEYS } from "@orb/contracts/inference";
import { makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { serverFactOf } from "#client/features/chat/lib/server-fact.ts";
import { refusedFieldFact } from "#inference/plan/server-fact.ts";
import { withServerFix } from "#server/domain/connection/substrate/server-fact.ts";

const RENAMED_TOP_K = "top_k_sampling";

test("a refused field names the sampler sent under this server's own key, not the stock spelling", () => {
  const renamed = { ...DEFAULT_SAMPLER_KEYS, topK: RENAMED_TOP_K };
  expect(refusedFieldFact(RENAMED_TOP_K, renamed)).toEqual({ kind: "sampler", knob: "topK" });
  // The stock key was not what this server was sent, so naming it reaches no fix.
  expect(refusedFieldFact(DEFAULT_SAMPLER_KEYS.topK, renamed)).toBeNull();
});

test.for([
  { name: "an unknown kind", detail: { [SERVER_FACT_DETAIL_KEYS.kind]: "voice" } },
  { name: "an unknown knob", detail: { [SERVER_FACT_DETAIL_KEYS.kind]: "sampler", [SERVER_FACT_DETAIL_KEYS.knob]: "tailFree" } },
  // `slotted` is the runtime's own level, never one a user picks, so it is no fix.
  { name: "a level no user picks", detail: { [SERVER_FACT_DETAIL_KEYS.kind]: "roles", [SERVER_FACT_DETAIL_KEYS.floor]: "slotted" } },
] as const)("a detail with $name offers no fix", ({ detail }) => {
  const values = new Map<string, string>(Object.entries(detail));
  expect(serverFactOf((key) => values.get(key) ?? null)).toBeNull();
});

test("a tools-off fix states the connection takes no tools over whatever it stated, and writes nothing once it does", () => {
  const generation: GenerationCapability = makeGenerationCapability({ tools: { parallel: true } });
  const stated: DeclaredCapability = { kind: "generation", generation: { tools: { parallel: false } } };
  expect(withServerFix(stated, generation, { kind: "tools-off" })).toEqual({ kind: "generation", generation: { tools: null } });
  const noTools: DeclaredCapability = { kind: "generation", generation: { tools: null } };
  expect(withServerFix(noTools, generation, { kind: "tools-off" })).toBeNull();
});

test("a parallel-calls fix on a server stated to take no tools writes nothing, and one with stated tools keeps them", () => {
  const generation: GenerationCapability = makeGenerationCapability({ tools: { parallel: true } });
  const noTools: DeclaredCapability = { kind: "generation", generation: { tools: null } };
  expect(withServerFix(noTools, generation, { kind: "parallel-control" })).toBeNull();
  const stated: DeclaredCapability = { kind: "generation", generation: { tools: { parallel: false } } };
  expect(withServerFix(stated, generation, { kind: "parallel-control" })).toEqual({
    kind: "generation",
    generation: { tools: { parallel: false, parallelControl: false } },
  });
});
