// The schema side of the record and explain suites: every leaf a block's zod schema names, enumerated from the schema
// itself, so a suite holds the record or the explanation to the schema rather than to a list it wrote.
import type { Capability, CapabilityBlockName } from "@orb/contracts/inference";
import { embeddingCapabilitySchema, generationCapabilitySchema, rerankCapabilitySchema } from "@orb/contracts/inference";
import { z } from "zod";
import type { CapabilityRecord, RecordSource } from "#inference-next/capability/record.ts";
import { MARK_ROWS, restate } from "#inference-next/capability/record.ts";
import { synthesizeCapability } from "#inference-next/capability/synthesize.ts";

/** The record a stage leaves when it restates the kind floor's fold as `capability`: the production stage path, so its
 *  projection is `capability` exactly when the restatement and the projection invert each other. */
export function restatedRecord(capability: Capability, source: RecordSource): CapabilityRecord {
  return restate(synthesizeCapability(capability.kind, { catalogRead: false }).record, source, capability);
}

export const BLOCK_SCHEMAS = {
  generation: generationCapabilitySchema,
  embedding: embeddingCapabilitySchema,
  rerank: rerankCapabilitySchema,
} satisfies Record<CapabilityBlockName, z.ZodObject>;

export type Path = readonly string[];
export const pathText = (path: Path): string => path.join(" > ");

export function isPrefix(prefix: Path, path: Path): boolean {
  return prefix.length <= path.length && prefix.every((key, index) => key === path[index]);
}

/** Every leaf of a zod object, recursing into every object and naming each member of a closed set. */
export function zodLeaves(schema: z.ZodObject, prefix: Path = []): readonly Path[] {
  return Object.entries<unknown>(schema.shape).flatMap(([key, field]) => {
    const inner: unknown = field instanceof z.ZodOptional ? field.unwrap() : field;
    const path = [...prefix, key];
    if (inner instanceof z.ZodObject) {
      return zodLeaves(inner, path);
    }
    if (inner instanceof z.ZodArray && inner.element instanceof z.ZodEnum) {
      return inner.element.options.map((member) => [...path, String(member)]);
    }
    return [path];
  });
}

/** The mark leaves of one block. */
export function marksOf(kind: CapabilityBlockName): readonly Path[] {
  return MARK_ROWS.filter((row) => row.block === kind).map((row) => row.mark);
}

/** Every schema leaf of one block but the marks: the leaves its record must hold. */
export function factLeaves(kind: CapabilityBlockName): readonly Path[] {
  const marks = marksOf(kind);
  return zodLeaves(BLOCK_SCHEMAS[kind]).filter((leaf) => !marks.some((mark) => isPrefix(mark, leaf)));
}

/** How a set of fact paths misses a block's schema: each schema leaf that sits under no fact or under several, and each
 *  fact that names no schema leaf. A fact may stand above several schema leaves, as an atomic set or object does. */
export function coverageGaps(
  kind: CapabilityBlockName,
  facts: readonly Path[],
): { readonly unexplained: readonly string[]; readonly unnamed: readonly string[] } {
  const leaves = factLeaves(kind);
  return {
    unexplained: leaves.filter((leaf) => facts.filter((fact) => isPrefix(fact, leaf)).length !== 1).map(pathText),
    unnamed: facts.filter((fact) => !leaves.some((leaf) => isPrefix(fact, leaf))).map(pathText),
  };
}
