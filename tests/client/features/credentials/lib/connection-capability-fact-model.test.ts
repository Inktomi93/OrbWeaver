// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// The override row's source says where its baseline came from. The baseline is the fold WITHOUT the declaration,
// re-synthesized on current evidence, so a save that moves the model id moves it too: the sentence may name
// the current fold, but it must never present that fold as a prior reading of the row.

import type { Capability, CapabilityExplanation, DeclaredCapability, FactSource, StructuredShape } from "@orb/contracts/inference";
import { connectionFieldsSchema, modelIdSchema, STRUCTURED_SHAPES } from "@orb/contracts/inference";
import { makeCapability, makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { capabilityFactRows } from "#client/features/credentials/lib/connection-capability-fact-model.ts";
import type { FactRow } from "#client/features/credentials/lib/connection-fact-model.ts";
import { grouped, NOT_STATED, parseFactValue, setDraftOf, tokens, withDeclaredOverride } from "#client/features/credentials/lib/connection-fact-model.ts";
import { CONNECTION_EXPLAIN_NO_SOURCE, CONNECTION_EXPLAIN_SOURCES, structuredShapesLabel } from "#client/features/credentials/lib/credentials-names.ts";

const WINDOW_PATH = "generation.context.window";

/** A generation fold at `window`, in the envelope the capability read returns. */
function generationAt(window: number): Capability {
  return makeCapability(makeGenerationCapability({ context: { window, windowEstimated: false } }));
}

function windowRow(capability: Capability, declared: DeclaredCapability | null, baseline: Capability, explanation?: CapabilityExplanation): FactRow {
  const row = capabilityFactRows(capability, declared, baseline, explanation).find((candidate) => candidate.path === WINDOW_PATH);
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
  const derived = capabilityFactRows(generationWithInput(922_000, true), null, generationWithInput(922_000, true), undefined).find(
    (candidate) => candidate.path === MAX_INPUT_PATH,
  );
  if (derived === undefined) {
    throw new Error("the editor draws no max-input row");
  }
  expect(derived.value).toBe(tokens(922_000));
  expect(derived.estimated).toBe(false);
  expect(derived.source).toContain("window − max output");

  // The fold clears the mark when a tier states the number itself, so the row must not repeat the derivation.
  const stated = capabilityFactRows(generationWithInput(900_000, false), null, generationWithInput(900_000, false), undefined).find(
    (candidate) => candidate.path === MAX_INPUT_PATH,
  );
  if (stated === undefined) {
    throw new Error("the editor draws no stated max-input row");
  }
  expect(stated.source).not.toContain("window − max output");
});

const STRUCTURED_PATH = "generation.output.structured";

function structuredRow(shapes: readonly StructuredShape[] | undefined, explanation?: CapabilityExplanation): FactRow {
  const output = { maxTokens: { min: 1, max: 4096 }, modalities: ["text" as const] };
  const capability = makeCapability(makeGenerationCapability({ output: shapes === undefined ? output : { ...output, structured: [...shapes] } }));
  const row = capabilityFactRows(capability, null, capability, explanation).find((candidate) => candidate.path === STRUCTURED_PATH);
  if (row === undefined) {
    throw new Error("the editor draws no structured-output row");
  }
  return row;
}

/** The resolver's record for a structured fact decided by `source`. */
function structuredExplanation(source: FactSource, shapes: readonly StructuredShape[]): CapabilityExplanation {
  const capability = makeCapability();
  return {
    task: "chat",
    model: modelIdSchema.parse("anthropic/claude-test"),
    api: null,
    capability,
    countMechanism: "quad-chars",
    facts: [{ fact: "structured", attempts: [{ source, outcome: "stated", value: [...shapes], won: true }], value: [...shapes] }],
  };
}

/** Every subset of the members, each in member order. */
function subsetsOf(members: readonly string[]): readonly (readonly string[])[] {
  const [head, ...rest] = members;
  return head === undefined ? [[]] : subsetsOf(rest).flatMap((subset) => [subset, [head, ...subset]]);
}

const READING_ORDER = ["schema", "tool-forced", "json-object", "prompted"] as const satisfies readonly StructuredShape[];

test("a route's stated carriers read by their words, the empty set reads no, and nothing stated reads not stated", () => {
  expect(structuredRow(["schema"]).value).toBe(structuredShapesLabel(["schema"]));
  // A set of several keeps every member, in the one order the list and the reading share, whichever order the route stated them in.
  expect(structuredRow(["json-object", "tool-forced"]).value).toBe(structuredShapesLabel(["tool-forced", "json-object"]));
  expect(structuredRow(["tool-forced", "json-object"]).value).toBe(structuredShapesLabel(["tool-forced", "json-object"]));
  expect(structuredRow([]).value).toBe(structuredShapesLabel([]));
  expect(structuredRow(undefined).value).toBe(NOT_STATED);
});

test("a stated set seeds its members chosen, an empty stated set and an unstated row seed none", () => {
  expect(structuredRow(["schema"]).draft).toBe("schema");
  expect(structuredRow(["json-object", "schema"]).draft).toBe(structuredRow(["schema", "json-object"]).draft);
  expect(structuredRow([]).draft).toBe("");
  // The unstated row opens on no answer: an editor seeded on "no" would offer a save that changes nothing.
  expect(structuredRow(undefined).draft).toBe("");
});

test("the structured-output row lists each carrier once in reading order, and every subset of them writes a declaration the door accepts", () => {
  const row = structuredRow(["schema"]);
  if (row.edit.kind !== "set") {
    throw new Error("the structured-output row is not a set over its carriers");
  }
  const edit = row.edit;
  expect(edit.members.map((member) => member.value)).toEqual(READING_ORDER);
  expect(new Set(edit.members.map((member) => member.value))).toEqual(new Set(STRUCTURED_SHAPES));
  expect(new Set(edit.members.map((member) => member.label)).size).toBe(STRUCTURED_SHAPES.length);
  const door = connectionFieldsSchema.shape.declared;
  for (const chosen of subsetsOf(edit.members.map((member) => member.value))) {
    const written = withDeclaredOverride(null, row, parseFactValue(edit, setDraftOf(edit, chosen)));
    expect(door.safeParse(written).success, chosen.join(",")).toBe(true);
    expect(written.generation?.output?.structured).toEqual(chosen);
  }
});

test("a row the resolver explains names the source the explain block names, and says so when it recorded none", () => {
  const floor = structuredRow(["schema"], structuredExplanation("family-floor", ["schema"]));
  expect(floor.source).toBe(CONNECTION_EXPLAIN_SOURCES["family-floor"]);
  expect(floor.source, "a floor guess is not a report").not.toContain("report");
  // The row follows the winner: the same value decided by another source reads that source.
  expect(structuredRow(["schema"], structuredExplanation("curated", ["schema"])).source).toBe(CONNECTION_EXPLAIN_SOURCES.curated);
  expect(structuredRow(["schema"], undefined).source).toBe(CONNECTION_EXPLAIN_NO_SOURCE);
});

test("an assumed limit keeps its assumed mark and names the source that decided the guess", () => {
  const guessed = makeCapability(makeGenerationCapability({ context: { window: 8192, windowEstimated: true } }));
  const explanation: CapabilityExplanation = {
    task: "chat",
    model: modelIdSchema.parse("own-model"),
    api: null,
    capability: guessed,
    countMechanism: "quad-chars",
    facts: [
      {
        fact: "window",
        attempts: [{ source: "kind-floor", outcome: "stated", value: 8192, won: true }],
        value: { window: 8192, estimated: true, declared: false, sendsWindow: false },
      },
    ],
  };
  const row = windowRow(guessed, null, guessed, explanation);
  expect(row.estimated).toBe(true);
  expect(row.source).toContain(CONNECTION_EXPLAIN_SOURCES["kind-floor"]);
  expect(row.source).toContain("assumed");
});
