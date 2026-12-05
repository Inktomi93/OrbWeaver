// The explainer: every fact of a record, for every kind, read from the record's own attempts through one generic walk
// (`leavesOf`), so an explanation cannot drift from the capability it explains and a new leaf is explained the moment the
// record holds it. Each attempt keeps its source, the role that source plays, its outcome, its value, whether it won and
// the evidence row's cite; the explanation names the route the record was folded for. A source is rendered by its
// generic fields alone: no source and no leaf has a branch here.
//
// The wire's seven generation facts are a projection of that explanation. A wire fact covers a key tuple of the
// generation block; its attempts are the explanation's steps under that tuple, each with the value the fact stood at
// after that step. A tier's step always shows (it stated the fact, even to restate the value below it); a post-fold
// stage shows where it changed the value or won the fact; a source the wire has no word for never shows. Only the
// record's own winning step is marked won, so a winner the wire cannot name leaves no attempt marked won rather than
// crowning the last one shown.

import { isDeepStrictEqual } from "node:util";
import type { BlockKeys, CapabilityBlockName, ExplainedFact, FactAttempt, GenerationCapability } from "@orb/contracts/inference";
import { TURNS_FLOOR } from "@orb/contracts/inference";
import type { RouteKey } from "../contract/identity.ts";
import type { AttemptCite, AttemptOutcome, CapabilityRecord, LeafKeys, RecordLeaf, RecordSource, SourceRole } from "./record.ts";
import { leavesOf, SOURCE_ROLES, valuesOf, wireSourceOf } from "./record.ts";

/** One attempt on one fact. `value` is what the source left the leaf at; a closed set's member and a silent attempt
 *  carry none. */
export interface ExplainedAttempt {
  readonly source: RecordSource;
  readonly role: SourceRole;
  readonly step: number;
  readonly outcome: AttemptOutcome;
  readonly won: boolean;
  readonly value?: unknown;
  readonly cite?: AttemptCite;
}

/** One fact of a block: its key tuple (and member, for a closed set), whether it stands stated or absent, its value,
 *  and every attempt that touched it in application order. */
export interface ExplainedLeaf<Name extends CapabilityBlockName> {
  readonly keys: LeafKeys<Name>;
  readonly member?: string;
  readonly outcome: "stated" | "absent";
  readonly value?: unknown;
  readonly attempts: readonly ExplainedAttempt[];
}

/** A record explained: its kind, the route it was folded for, and every leaf the kind's block holds. */
export type RecordExplanation = {
  readonly [Name in CapabilityBlockName]: { readonly kind: Name; readonly route: RouteKey; readonly leaves: readonly ExplainedLeaf<Name>[] };
}[CapabilityBlockName];

function explainedLeaf<Name extends CapabilityBlockName>({ keys, member, fact }: RecordLeaf<Name>): ExplainedLeaf<Name> {
  const attempts = fact.attempts.map((attempt): ExplainedAttempt => {
    const shown = {
      source: attempt.source,
      role: SOURCE_ROLES[attempt.source],
      step: attempt.step,
      outcome: attempt.outcome,
      won: attempt.won,
      ...(attempt.cite === undefined ? {} : { cite: attempt.cite }),
    };
    // A member's value is its position in the statement that won it, which says nothing a reader can use.
    return member === undefined && "value" in attempt ? { ...shown, value: attempt.value } : shown;
  });
  const membership = member === undefined ? {} : { member };
  return fact.outcome === "stated" && member === undefined
    ? { keys, outcome: "stated", value: fact.value, attempts }
    : { keys, ...membership, outcome: fact.outcome, attempts };
}

/** Every fact of `record`, folded for `route`, with every attempt that touched it. */
export function explainOf(record: CapabilityRecord, route: RouteKey): RecordExplanation {
  switch (record.kind) {
    case "generation":
      return { kind: "generation", route, leaves: leavesOf(record).map(explainedLeaf) };
    case "embedding":
      return { kind: "embedding", route, leaves: leavesOf(record).map(explainedLeaf) };
    case "rerank":
      return { kind: "rerank", route, leaves: leavesOf(record).map(explainedLeaf) };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The wire's seven generation facts.

type GenerationRecord = Extract<CapabilityRecord, { readonly kind: "generation" }>;
type GenerationExplanation = Extract<RecordExplanation, { readonly kind: "generation" }>;

/** The generation block a record stood at after `step`, each projected once per explanation. */
function snapshots(record: GenerationRecord): (step: number) => GenerationCapability {
  const byStep = new Map<number, GenerationCapability>();
  return (step) => {
    const held = byStep.get(step);
    if (held !== undefined) {
      return held;
    }
    const projected = valuesOf(record, step);
    if (projected.kind !== "generation") {
      throw new Error("a generation record projected to another kind");
    }
    byStep.set(step, projected.generation);
    return projected.generation;
  };
}

function isUnder(prefix: readonly string[], keys: readonly string[]): boolean {
  return prefix.length <= keys.length && prefix.every((key, index) => key === keys[index]);
}

/** One wire fact's attempts: the explanation's steps under `keys` in order, with the value `read` takes from the block
 *  after each. The step holding the record's own winner is the one marked won. */
function attemptsOf<Value>(
  explained: GenerationExplanation,
  at: (step: number) => GenerationCapability,
  keys: BlockKeys<GenerationCapability>,
  read: (generation: GenerationCapability) => Value | null,
): readonly FactAttempt<Value>[] {
  const under = explained.leaves.filter((leaf) => isUnder(keys, leaf.keys)).flatMap((leaf) => leaf.attempts);
  const winningStep = Math.max(...under.filter((attempt) => attempt.won).map((attempt) => attempt.step));
  const steps = Map.groupBy(
    under.toSorted((left, right) => left.step - right.step),
    (attempt) => attempt.step,
  );
  return [...steps].flatMap(([step, attempts]): FactAttempt<Value>[] => {
    const first = attempts[0];
    const source = first === undefined ? undefined : wireSourceOf(first.source);
    if (source === undefined) {
      return [];
    }
    const won = step === winningStep;
    if (attempts.every((attempt) => attempt.outcome === "catalog-miss")) {
      return [{ source, outcome: "catalog-miss", value: null, won }];
    }
    const value = read(at(step));
    if (SOURCE_ROLES[source] === "stage" && !won && isDeepStrictEqual(value, read(at(step - 1)))) {
      return [];
    }
    return [{ source, outcome: "stated", value, won }];
  });
}

/** The wire record: each generation fact's attempts beside the final value the capability holds, marks included, read
 *  from `explained`, the explanation of `record`. A non-generation record has no generation facts. */
export function explainFacts(record: CapabilityRecord, explained: RecordExplanation): readonly ExplainedFact[] {
  if (record.kind !== "generation" || explained.kind !== "generation") {
    return [];
  }
  const at = snapshots(record);
  const final = at(record.steps);
  return [
    {
      fact: "window",
      attempts: attemptsOf(explained, at, ["context", "window"], (generation) => generation.context.window),
      value: {
        window: final.context.window,
        estimated: final.context.windowEstimated === true,
        declared: final.context.windowDeclared === true,
        ...(final.context.settable === undefined ? {} : { settableMax: final.context.settable.max }),
        sendsWindow: final.context.sendsWindow === true,
      },
    },
    {
      fact: "maxOutput",
      attempts: attemptsOf(explained, at, ["output", "maxTokens"], (generation) => generation.output.maxTokens.max),
      value: {
        max: final.output.maxTokens.max,
        estimated: final.output.maxTokensEstimated === true,
        declared: final.output.maxTokensDeclared === true,
      },
    },
    { fact: "samplers", attempts: attemptsOf(explained, at, ["sampling"], (generation) => generation.sampling), value: final.sampling },
    { fact: "tools", attempts: attemptsOf(explained, at, ["tools"], (generation) => generation.tools ?? null), value: final.tools ?? null },
    {
      fact: "structured",
      attempts: attemptsOf(explained, at, ["output", "structured"], (generation) => generation.output.structured ?? null),
      value: final.output.structured ?? null,
    },
    { fact: "reasoning", attempts: attemptsOf(explained, at, ["reasoning"], (generation) => generation.reasoning), value: final.reasoning },
    {
      fact: "turns",
      attempts: attemptsOf(explained, at, ["turns"], (generation) => generation.turns ?? TURNS_FLOOR),
      value: { ...(final.turns ?? TURNS_FLOOR), estimated: [...(final.turnsEstimated ?? [])] },
    },
  ];
}
