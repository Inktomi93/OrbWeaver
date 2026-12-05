// The explainer: the wire's seven generation facts read from the fact record's own attempts, so `resolveExplain` reports
// the decision path that produced a turn's values instead of re-deriving it. A wire fact covers a key tuple of the
// generation block; its attempts are the record's steps that touched any leaf under it, each with the value the fact
// stood at after that step. A tier's step always shows (it stated the fact, even to restate the value below it); a
// post-fold stage shows only where it changed the value; a derivation has no wire source and never shows.

import { isDeepStrictEqual } from "node:util";
import type { BlockKeys, ExplainedFact, FactAttempt, GenerationCapability } from "@orb/contracts/inference";
import { TURNS_FLOOR } from "@orb/contracts/inference";
import type { CapabilityRecord } from "./record.ts";
import { attemptsAt, SOURCE_ROLES, valuesOf, wireSourceOf } from "./record.ts";

type GenerationRecord = Extract<CapabilityRecord, { readonly kind: "generation" }>;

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

/** One wire fact's attempts: the record's steps under `keys` in order, with the value `read` takes from the block after
 *  each, the last one that stated a value winning. */
function attemptsOf<Value>(
  record: GenerationRecord,
  at: (step: number) => GenerationCapability,
  keys: BlockKeys<GenerationCapability>,
  read: (generation: GenerationCapability) => Value | null,
): readonly FactAttempt<Value>[] {
  const steps = Map.groupBy(attemptsAt(record, keys), (attempt) => attempt.step);
  const shown = [...steps].flatMap(([step, attempts]): Omit<FactAttempt<Value>, "won">[] => {
    const source = attempts[0] === undefined ? undefined : wireSourceOf(attempts[0].source);
    if (source === undefined) {
      return [];
    }
    if (attempts.every((attempt) => attempt.outcome === "catalog-miss")) {
      return [{ source, outcome: "catalog-miss", value: null }];
    }
    const value = read(at(step));
    if (SOURCE_ROLES[source] === "stage" && isDeepStrictEqual(value, read(at(step - 1)))) {
      return [];
    }
    return [{ source, outcome: "stated", value }];
  });
  const winner = shown.findLastIndex((attempt) => attempt.outcome === "stated");
  return shown.map((attempt, index) => ({ ...attempt, won: index === winner }));
}

/** The wire record: each generation fact's attempts beside the final value the capability holds, marks included. A
 *  non-generation record has no generation facts. */
export function explainFacts(record: CapabilityRecord): readonly ExplainedFact[] {
  if (record.kind !== "generation") {
    return [];
  }
  const at = snapshots(record);
  const final = at(record.steps);
  return [
    {
      fact: "window",
      attempts: attemptsOf(record, at, ["context", "window"], (generation) => generation.context.window),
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
      attempts: attemptsOf(record, at, ["output", "maxTokens"], (generation) => generation.output.maxTokens.max),
      value: {
        max: final.output.maxTokens.max,
        estimated: final.output.maxTokensEstimated === true,
        declared: final.output.maxTokensDeclared === true,
      },
    },
    { fact: "samplers", attempts: attemptsOf(record, at, ["sampling"], (generation) => generation.sampling), value: final.sampling },
    { fact: "tools", attempts: attemptsOf(record, at, ["tools"], (generation) => generation.tools ?? null), value: final.tools ?? null },
    {
      fact: "structured",
      attempts: attemptsOf(record, at, ["output", "structured"], (generation) => generation.output.structured ?? null),
      value: final.output.structured ?? null,
    },
    { fact: "reasoning", attempts: attemptsOf(record, at, ["reasoning"], (generation) => generation.reasoning), value: final.reasoning },
    {
      fact: "turns",
      attempts: attemptsOf(record, at, ["turns"], (generation) => generation.turns ?? TURNS_FLOOR),
      value: { ...(final.turns ?? TURNS_FLOOR), estimated: [...(final.turnsEstimated ?? [])] },
    },
  ];
}
