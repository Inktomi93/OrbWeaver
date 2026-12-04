// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// The override row's source says where its baseline came from. The baseline is the fold WITHOUT the declaration,
// re-synthesized on current evidence, so a save that moves the model id moves it too: the sentence may name
// the current fold, but it must never present that fold as a prior reading of the row.

import type { Capability, DeclaredCapability, StructuredShape } from "@orb/contracts/inference";
import { connectionFieldsSchema, STRUCTURED_SHAPES } from "@orb/contracts/inference";
import { makeCapability, makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { capabilityFactRows } from "#client/features/credentials/lib/connection-capability-fact-model.ts";
import type { FactRow } from "#client/features/credentials/lib/connection-fact-model.ts";
import { grouped, NOT_STATED, parseFactValue, tokens, withDeclaredOverride } from "#client/features/credentials/lib/connection-fact-model.ts";
import { STRUCTURED_SHAPE_LABELS, structuredShapesLabel } from "#client/features/credentials/lib/credentials-names.ts";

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
  // window together; the undeclared fold on the new evidence is 262,144. The sentence must be a function of the
  // baseline the row ACTUALLY received — move the fold and the words follow. A stored prior would read the same for
  // both baselines.
  const declared: DeclaredCapability = { generation: { context: { window: 131_072 } } };
  const current = windowRow(generationAt(131_072), declared, generationAt(262_144));
  const moved = windowRow(generationAt(131_072), declared, generationAt(1_048_576));

  expect(current.overridden).toBe(true);
  expect(moved.overridden).toBe(true);
  expect(current.source).toContain(grouped(262_144));
  expect(moved.source).toContain(grouped(1_048_576));
  expect(current.source, "the source tracks the baseline fold it was given").not.toBe(moved.source);
});

test("a raised override names the value asked for, the floor in effect, and the current fold", () => {
  const declared: DeclaredCapability = { generation: { context: { window: 512 } } };
  const row = windowRow(generationAt(1024), declared, generationAt(262_144));

  expect(row.overridden).toBe(true);
  // All three numbers are facts the reader needs, and each is the client's own formatting of a value the row holds:
  // the declaration, the floor the resolver raised it to, and the fold without the declaration.
  expect(row.source).toContain(grouped(512));
  expect(row.source).toContain(grouped(1024));
  expect(row.source).toContain(grouped(262_144));
});

const MAX_INPUT_PATH = "generation.context.maxInputTokens";

/** A generation fold whose input cap (and its provenance mark) the resolver stated. */
function generationWithInput(maxInputTokens: number, inputDerived: boolean): Capability {
  return makeCapability(
    makeGenerationCapability({
      context: { window: 1_050_000, maxInputTokens, ...(inputDerived ? { inputDerived: true } : {}) },
    }),
  );
}

test("a derived max input names the vendor's pair arithmetic, and a stated one does not", () => {
  const derived = capabilityFactRows(generationWithInput(922_000, true), null, generationWithInput(922_000, true)).find(
    (candidate) => candidate.path === MAX_INPUT_PATH,
  );
  if (derived === undefined) {
    throw new Error("the editor draws no max-input row");
  }
  expect(derived.value).toBe(tokens(922_000));
  expect(derived.estimated).toBe(false);
  expect(derived.source).toContain("window − max output");

  // The fold clears the mark when a tier states the number itself, so the row must not repeat the derivation.
  const stated = capabilityFactRows(generationWithInput(900_000, false), null, generationWithInput(900_000, false)).find(
    (candidate) => candidate.path === MAX_INPUT_PATH,
  );
  if (stated === undefined) {
    throw new Error("the editor draws no stated max-input row");
  }
  expect(stated.source).not.toContain("window − max output");
});

const STRUCTURED_PATH = "generation.output.structured";

function structuredRow(shapes: readonly StructuredShape[] | undefined): FactRow {
  const output = { maxTokens: { min: 1, max: 4096 }, modalities: ["text" as const] };
  const capability = makeCapability(makeGenerationCapability({ output: shapes === undefined ? output : { ...output, structured: [...shapes] } }));
  const row = capabilityFactRows(capability, null, capability).find((candidate) => candidate.path === STRUCTURED_PATH);
  if (row === undefined) {
    throw new Error("the editor draws no structured-output row");
  }
  return row;
}

test("a route's stated carriers read by their words, the empty set reads no, and nothing stated reads not stated", () => {
  expect(structuredRow(["schema"]).value).toBe(structuredShapesLabel(["schema"]));
  // A set of several keeps every member, strongest first, instead of collapsing to a yes.
  expect(structuredRow(["json-object", "tool-forced"]).value).toBe(structuredShapesLabel(["json-object", "tool-forced"]));
  expect(structuredRow([]).value).toBe(structuredShapesLabel([]));
  expect(structuredRow(undefined).value).toBe(NOT_STATED);
  expect(structuredRow(["schema"]).draft).toBe(STRUCTURED_SHAPE_LABELS.schema);
  // The editor seeds a stated set of two on the answer that names both, whichever order the route stated them in.
  const both = structuredShapesLabel(["json-object", "schema"]);
  expect(structuredRow(["schema", "json-object"]).draft).toBe(both);
  expect(structuredRow(["json-object", "schema"]).draft).toBe(both);
});

test("every answer the structured-output row offers writes a declaration the connection door accepts", () => {
  const row = structuredRow(["schema"]);
  if (row.edit.kind !== "choice") {
    throw new Error("the structured-output row is not a choice over its shapes");
  }
  const door = connectionFieldsSchema.shape.declared;
  // A route states a SET, so the answers are every set the shape tuple allows, each by its own words and none twice.
  const labels = row.edit.choices.map((choice) => choice.label);
  expect(labels).toHaveLength(2 ** STRUCTURED_SHAPES.length);
  expect(new Set(labels).size).toBe(labels.length);
  expect(labels[0]).toBe(structuredShapesLabel([]));
  for (const choice of row.edit.choices) {
    const written = withDeclaredOverride(null, row, parseFactValue(row.edit, choice.label));
    expect(door.safeParse(written).success, choice.label).toBe(true);
    expect(written.generation?.output?.structured).toEqual(choice.writes);
  }
});
