// The explainer: every fact of a record, for every kind, read from the record's own attempts through one generic walk
// (`leavesOf`), so an explanation cannot drift from the capability it explains and a new leaf is explained the moment the
// record holds it. Each attempt keeps its source, the role that source plays, its outcome, its value, whether it won and
// the evidence row's cite. A source is rendered by its generic fields alone: no source and no leaf has a branch here.
// `won` is the record's own: only the winning attempt of each leaf carries it.

import type { CapabilityBlockName, CapabilityFacts, LeafAttempt } from "@orb/contracts/inference";
import { factsSchema, SOURCE_ROLES } from "@orb/contracts/inference";
import type { CapabilityRecord, Fact, RecordLeaf } from "./record.ts";
import { leavesOf } from "./record.ts";

type AnyAttempt = Fact<unknown>["attempts"][number];

function explainedAttempt(attempt: AnyAttempt, member: boolean): LeafAttempt<unknown> {
  const shown = {
    source: attempt.source,
    role: SOURCE_ROLES[attempt.source],
    step: attempt.step,
    outcome: attempt.outcome,
    won: attempt.won,
    ...(attempt.cite === undefined ? {} : { cite: attempt.cite }),
  };
  // A member's value is its position in the statement that won it, which says nothing a reader can use.
  return !member && "value" in attempt ? { ...shown, value: attempt.value } : shown;
}

function explainedLeaf<Name extends CapabilityBlockName>({ keys, member, fact }: RecordLeaf<Name>): unknown {
  const attempts = fact.attempts.map((attempt) => explainedAttempt(attempt, member !== undefined));
  if (member !== undefined) {
    return { keys, member, outcome: fact.outcome, attempts };
  }
  return fact.outcome === "stated" ? { keys, outcome: "stated", value: fact.value, attempts } : { keys, outcome: "absent", attempts };
}

/** Every fact of `record` with every attempt that touched it, as the wire carries them. Each block's facts pass
 *  through its wire schema, so the typed value comes from a parse. */
export function explainOf(record: CapabilityRecord): CapabilityFacts {
  switch (record.kind) {
    case "generation":
      return { kind: "generation", leaves: factsSchema.generation.parse(leavesOf(record).map(explainedLeaf)) };
    case "embedding":
      return { kind: "embedding", leaves: factsSchema.embedding.parse(leavesOf(record).map(explainedLeaf)) };
    case "rerank":
      return { kind: "rerank", leaves: factsSchema.rerank.parse(leavesOf(record).map(explainedLeaf)) };
  }
}
