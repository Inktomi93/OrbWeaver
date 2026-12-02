// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// The override row's source says where its baseline came from. The baseline is the fold WITHOUT the declaration,
// re-synthesized on current evidence, so a save that moves the model id moves it too (4527): the sentence may name
// the current fold, but it must never present that fold as a prior reading of the row.

import type { Capability, DeclaredCapability } from "@orb/contracts/inference";
import { makeCapability, makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { capabilityFactRows } from "#client/features/credentials/lib/connection-capability-fact-model.ts";
import type { FactRow } from "#client/features/credentials/lib/connection-fact-model.ts";

const WINDOW_PATH = "generation.context.window";

/** A generation fold at `window`, in the envelope the capability read returns. */
function generationAt(window: number): Capability {
  return makeCapability(makeGenerationCapability({ context: { window, windowEstimated: false } }));
}

function windowRow(capability: Capability, declared: DeclaredCapability | null, baseline: Capability): FactRow {
  const row = capabilityFactRows(capability, declared, baseline).find((candidate) => candidate.path === WINDOW_PATH);
  if (row === undefined) {
    throw new Error("the editor draws no context-window row");
  }
  return row;
}

test("a window override on a re-saved model id names the current fold, never a prior reading", () => {
  // The reported case: the row read 8,192 (the assumed floor) before a save that changed the model id and the
  // window together; the undeclared fold on the new evidence is 262,144. The old sentence called that "it was".
  const currentBaseline = 262_144;
  const declared: DeclaredCapability = { generation: { context: { window: 131_072 } } };
  const row = windowRow(generationAt(131_072), declared, generationAt(currentBaseline));

  expect(row.overridden).toBe(true);
  // The current fold is named as a fold, and no verb in the sentence claims a history the row never had.
  expect(row.source).toContain("current connection facts");
  expect(row.source).toContain("262,144");
  expect(row.source).not.toMatch(/\bit was\b/i);
});

test("a raised override names the floor in effect and still calls the baseline the current fold", () => {
  const declared: DeclaredCapability = { generation: { context: { window: 512 } } };
  const row = windowRow(generationAt(1024), declared, generationAt(262_144));

  expect(row.overridden).toBe(true);
  expect(row.source).toContain("current connection facts");
  expect(row.source).not.toMatch(/\bit was\b/i);
});
