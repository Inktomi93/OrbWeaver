// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// The override row's source says where its baseline came from. The baseline is the fold WITHOUT the declaration,
// re-synthesized on current evidence, so a save that moves the model id moves it too: the sentence may name
// the current fold, but it must never present that fold as a prior reading of the row.

import type { FactRow } from "@orb/client/lib";
import { factRowId, grouped, tokens } from "@orb/client/lib";
import type { Capability, CapabilityExplanation, DeclaredCapability, FactSource, RouteKey, StructuredShape } from "@orb/contracts/inference";
import {
  connectionFieldsSchema,
  declaredCapabilitySchema,
  EMBEDDING_IMAGE_ITEMS,
  modelIdSchema,
  OPENROUTER_PROVIDER_ID,
  providerIdSchema,
  STRUCTURED_SHAPES,
  WARNING_CODE,
  WIRE,
} from "@orb/contracts/inference";
import type { MakeFactsOptions } from "@orb/testkit/iso";
import { makeCapability, makeCapabilityFacts, makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { CapabilityFactView } from "#client/features/credentials/lib/connection-capability-fact-model.ts";
import { CONNECTION_EDITOR_FACT_KEYS, capabilityFactRows, purposeWarningNote } from "#client/features/credentials/lib/connection-capability-fact-model.ts";
import { NOT_STATED, parseFactValue, setDraftOf, withDeclaredOverride } from "#client/features/credentials/lib/connection-fact-model.ts";
import {
  CONNECTION_EXPLAIN_NO_SOURCE,
  CONNECTION_EXPLAIN_SOURCES,
  declaredOverridesMeasuredNote,
  FACT_NAMES,
  structuredShapesLabel,
} from "#client/features/credentials/lib/credentials-names.ts";

const WINDOW_ROW = factRowId(CONNECTION_EDITOR_FACT_KEYS["context-window"]);
const ROUTE: RouteKey = {
  provider: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
  wire: WIRE.openaiCompat,
  api: null,
  path: null,
  nativeChat: null,
  samplerEnvelope: null,
};

/** A generation fold at `window`, in the envelope the capability read returns. */
function generationAt(window: number): Capability {
  return makeCapability(makeGenerationCapability({ context: { window } }));
}

/** The capability read's view of `capability`: its facts as the fold leaves them, and the fold without the declaration. */
function viewOf(capability: Capability, baseline: Capability = capability, options: MakeFactsOptions = {}): CapabilityFactView {
  return { capability, facts: makeCapabilityFacts(capability, options), baseline };
}

function rowAt(view: CapabilityFactView, id: string, declared: DeclaredCapability | null = null, explanation?: CapabilityExplanation): FactRow | undefined {
  return capabilityFactRows(view, declared, explanation).find((candidate) => factRowId(candidate.keys) === id);
}

function windowRow(capability: Capability, declared: DeclaredCapability | null, baseline: Capability, explanation?: CapabilityExplanation): FactRow {
  const row = rowAt(viewOf(capability, baseline), WINDOW_ROW, declared, explanation);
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

const MAX_INPUT_ROW = factRowId(["generation", "context", "maxInputTokens"]);
const MAX_INPUT_LEAF = { keys: ["context", "maxInputTokens"] } as const;

/** A generation fold whose input cap the resolver states, from a tier or from the window-minus-output derivation. */
function inputRow(maxInputTokens: number, derived: boolean): FactRow {
  const capability = makeCapability(makeGenerationCapability({ context: { window: 1_050_000, maxInputTokens } }));
  const row = rowAt(viewOf(capability, capability, derived ? { derived: [{ ...MAX_INPUT_LEAF, by: "input-limit" }] } : {}), MAX_INPUT_ROW);
  if (row === undefined) {
    throw new Error("the editor draws no max-input row");
  }
  return row;
}

test("a derived max input names the vendor's pair arithmetic, and a stated one does not", () => {
  const derived = inputRow(922_000, true);
  expect(derived.value).toBe(tokens(922_000));
  expect(derived.estimated).toBe(false);
  expect(derived.source).toContain("window − max output");

  // A tier that states the number itself wins the leaf, so the row must not repeat the derivation.
  expect(inputRow(900_000, false).source).not.toContain("window − max output");
});

const STRUCTURED_ROW = factRowId(["generation", "output", "structured"]);
const INPUT_ROW = factRowId(["generation", "input"]);

function structuredRow(shapes: readonly StructuredShape[] | undefined, explanation?: CapabilityExplanation): FactRow {
  const output = { maxTokens: { min: 1, max: 4096 }, modalities: ["text" as const] };
  const capability = makeCapability(makeGenerationCapability({ output: shapes === undefined ? output : { ...output, structured: [...shapes] } }));
  const row = rowAt(viewOf(capability), STRUCTURED_ROW, null, explanation);
  if (row === undefined) {
    throw new Error("the editor draws no structured-output row");
  }
  return row;
}

/** The resolver's record for a structured fact decided by `source`. */
function structuredExplanation(source: FactSource, shapes: readonly StructuredShape[]): CapabilityExplanation {
  const output = { maxTokens: { min: 1, max: 4096 }, modalities: ["text" as const], structured: [...shapes] };
  const capability = makeCapability(makeGenerationCapability({ output }));
  return {
    model: modelIdSchema.parse("anthropic/claude-test"),
    capability,
    countMechanism: "quad-chars",
    unmeasured: [],
    route: ROUTE,
    facts: makeCapabilityFacts(capability, { source }),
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
  const floor = structuredRow(["schema"], structuredExplanation("kind-floor", ["schema"]));
  expect(floor.source).toBe(CONNECTION_EXPLAIN_SOURCES["kind-floor"]);
  expect(floor.source, "a floor guess is not a report").not.toContain("report");
  // The row follows the winner: the same value decided by another source reads that source.
  expect(structuredRow(["schema"], structuredExplanation("curated", ["schema"])).source).toBe(CONNECTION_EXPLAIN_SOURCES.curated);
  // With no explanation the row reads the capability read's own facts; a leaf no source stated has no winner to name.
  expect(structuredRow(["schema"], undefined).source).toBe(CONNECTION_EXPLAIN_SOURCES.advertised);
  // A closed set's row names the source that won its members.
  const input = makeCapability(makeGenerationCapability({ input: ["text", "image"] }));
  expect(rowAt(viewOf(input, input, { source: "curated" }), INPUT_ROW)?.source).toBe(CONNECTION_EXPLAIN_SOURCES.curated);
  // The control: an empty facts read has no winner to name.
  const silent: CapabilityFactView = { capability: input, facts: { kind: "generation", leaves: [] }, baseline: input };
  expect(rowAt(silent, INPUT_ROW)?.source).toBe(CONNECTION_EXPLAIN_NO_SOURCE);
});

test("an assumed limit reads as assumed from its fact and names the source that decided the guess", () => {
  const guessed = makeCapability(makeGenerationCapability({ context: { window: 8192 } }));
  const explanation: CapabilityExplanation = {
    model: modelIdSchema.parse("own-model"),
    capability: guessed,
    countMechanism: "quad-chars",
    unmeasured: [],
    route: ROUTE,
    facts: makeCapabilityFacts(guessed, { estimated: [{ keys: ["context", "window"] }] }),
  };
  const row = rowAt(viewOf(guessed), WINDOW_ROW, null, explanation);
  expect(row?.estimated).toBe(true);
  expect(row?.source).toContain(CONNECTION_EXPLAIN_SOURCES["kind-floor"]);
  expect(row?.source).toContain("assumed");
  // The control: the same value a tier stated reads as no guess, so the guess came from the fact, not the number.
  const stated = rowAt(viewOf(guessed, guessed), WINDOW_ROW);
  expect(stated?.estimated).toBe(false);
});

test("an embedder whose image item form nobody states offers a row for it, and the form the user picks is a declaration the server takes", () => {
  const embedding = { dims: 2, mrl: false, maxInputTokens: 2048, input: ["text", "image"], output: ["vector"], instructionAware: false } as const;
  const stated = { ...embedding, input: [...embedding.input], output: ["vector" as const] satisfies ["vector"] };
  const embedder: Capability = { kind: "embedding", embedding: stated };
  const row = rowAt(viewOf(embedder), factRowId(["embedding", "imageItem"]));
  expect(row).toMatchObject({ overridden: false, edit: { kind: "enum", options: EMBEDDING_IMAGE_ITEMS } });
  if (row === undefined) {
    throw new Error("the editor draws no image item row");
  }
  const declared = withDeclaredOverride(null, row, parseFactValue(row.edit, "part-array"));
  expect(declared).toEqual({ embedding: { imageItem: "part-array" } });
  // The write is one the stored declaration's own schema takes.
  expect(declaredCapabilitySchema.safeParse({ kind: "embedding", ...declared }).success).toBe(true);
  // The control: with the form declared, the row reads as the user's override.
  const effective: Capability = { kind: "embedding", embedding: { ...stated, imageItem: "part-array" } };
  expect(rowAt(viewOf(effective, embedder), factRowId(["embedding", "imageItem"]), { kind: "embedding", ...declared })).toMatchObject({
    overridden: true,
    value: "part-array",
  });
});

// The explain walk's half of the one name is `connection-explain-model.test.ts`.
test("the Purpose note names a fact as its editor row does, and by the explain walk's keys where the editor draws no row", () => {
  const cases = [
    { leaf: ["context", "window"], name: FACT_NAMES.contextWindow },
    { leaf: ["sampling"], name: factRowId(["sampling"]) },
    // A leaf of several keys is where a spelling of its own would part from the walk's.
    { leaf: ["reasoning", "budgetRange"], name: factRowId(["reasoning", "budgetRange"]) },
  ] as const;
  for (const { leaf, name } of cases) {
    const note = purposeWarningNote("generation", { code: WARNING_CODE.declaredOverridesMeasured, leaf, message: "sent" });
    expect(note.text, leaf.join(".")).toBe(declaredOverridesMeasuredNote(name));
    expect(note.fact, leaf.join(".")).toBe(factRowId(["generation", ...leaf]));
  }
});
