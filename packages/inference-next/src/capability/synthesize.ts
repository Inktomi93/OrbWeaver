// The capability synthesis: ONE fold over the evidence bundle in `EVIDENCE_TIERS` order (§6.2), with this package's
// `sibling-route` tier directly below `curated`, written into the fact record (`record.ts`), which is its only output.
// The kind floor seeds every leaf as a guess; each tier's patch adds an attempt on every leaf it states, at the granularity `LEAF_GRANULARITY` declares. `declared` WINS over a dated
// measurement WITH a `declared_overrides_measured` warning naming the field: the user's box is the truth about the
// user's box; a shipped measurement describes OUR probe of SOME deployment.
//
// `sampling` is one fact: it is the STATED SET of knobs a tier vouches for (§8.7 step 2: absent ⇒ not honoured; D68:
// absence is the fail-closed truth), and a patch grammar cannot express a measured ABSENCE. The case that fixes the
// rule: OpenRouter's catalog ADVERTISES `temperature` for anthropic/claude-opus-5 and strips it upstream, so the dated
// measured `{}` must beat the advertised range. The same rule makes a connection's `declared.sampling` the WHOLE list
// it checkboxes.
//
// One exception to "a higher tier overrides": an `advertised` reasoning arm that states `supportsMaxTokens` does not
// replace a lower tier's `budget` mode. A catalog that spells every reasoning model `effort` says only that the route
// takes a token budget, never which mode the model thinks in (`budgetOverEffortMode`).
//
// Two leaves are derived after the fold, each an attempt from its derivation stage: the input cap a row marks
// `inputDerived` (window − output, from two stated halves), and a reranker's minimum pair window.

import type { CapabilityOverride, EmbeddingCapability, EvidenceTier, ModelKind, RerankCapability, ResolvedWarning } from "@orb/contracts/inference";
import { EMBEDDING_FLOOR, EVIDENCE_TIERS, GENERATION_FLOOR, RERANK_FLOOR, RERANK_MIN_WINDOW_TOKENS } from "@orb/contracts/inference";
import type { Evidence } from "../contract/capability.ts";
import { assertNever } from "../contract/errors.ts";
import type { AttemptCite, CapabilityRecord, PackageTier } from "./record.ts";
import { derive, FoldWriter, valuesOf, winnerAt } from "./record.ts";
import { SIBLING_ROUTE_CITE } from "./sources/sibling-route/openrouter.ts";

type GenerationPatch = NonNullable<CapabilityOverride["generation"]>;

/** The tiers that carry evidence rows. The kind floor is code, seeded before the fold. */
type FoldTier = Exclude<EvidenceTier, "family-floor" | "kind-floor">;

/** This package's ladder: the evidence tiers with the package's own placed, `sibling-route` directly below `curated`. */
type LadderTier = FoldTier | PackageTier;

/** Where each shipped tier sits in this package's ladder, highest first; the two floors are seeded, never folded. */
const LADDER_PLACES = {
  declared: ["declared"],
  measured: ["measured"],
  advertised: ["advertised"],
  curated: ["curated", "sibling-route"],
  "family-floor": [],
  "kind-floor": [],
} as const satisfies Record<EvidenceTier, readonly LadderTier[]>;

/** The fold applies the lowest tier first, so a higher tier overrides it: the reverse of the ladder. */
const FOLD_ORDER: readonly LadderTier[] = EVIDENCE_TIERS.flatMap((tier): readonly LadderTier[] => LADDER_PLACES[tier]).toReversed();

/** The generation leaves a model list never states, so its silence is no miss about them. */
const CATALOG_SILENT_GENERATION = [["turns"]] as const;

/** The sibling-route tier is generation-only: an embedding or rerank leaf is hashed into a persisted generation id, so a
 *  value copied from another route would move a live vector space (decision 6 of the model-facts plan). */
const NO_SIBLING: readonly never[] = [];

/** What the fold hands the resolver: the record, and the warnings the fold raised. */
export interface SynthesizedRecord {
  readonly record: CapabilityRecord;
  readonly warnings: readonly ResolvedWarning[];
}

/** One patch, with the cite of the evidence row it came from. A list's arm and a declaration are no row. */
interface TierPatch<P> {
  readonly patch: P;
  readonly cite?: AttemptCite;
}

/** One kind's patches per tier: `curated` and `measured` hold rows, `advertised` and `declared` one patch. The record
 *  type fails `tsc` when a tier joins the ladder without a source here. */
function patchesByTier<P extends object>(
  evidence: Evidence,
  armOf: (row: CapabilityOverride) => P | undefined,
  advertised: P | undefined,
  declared: P | undefined,
): Record<FoldTier, readonly TierPatch<P>[]> {
  const uncited = (patch: P | undefined): TierPatch<P>[] => (patch === undefined ? [] : [{ patch }]);
  const cited = (row: CapabilityOverride): TierPatch<P>[] => {
    const patch = armOf(row);
    if (patch === undefined) {
      return [];
    }
    return row.evidence === undefined ? [{ patch }] : [{ patch, cite: { dated: row.evidence.dated, cite: row.evidence.cite } }];
  };
  return {
    declared: uncited(declared),
    measured: (evidence.measured ?? []).flatMap(cited),
    advertised: uncited(advertised),
    curated: (evidence.curated ?? []).flatMap(cited),
  };
}

/** Every patch, lowest tier first. */
function inFoldOrder<P>(byTier: Record<LadderTier, readonly TierPatch<P>[]>): readonly P[] {
  return FOLD_ORDER.flatMap((tier) => byTier[tier].map(({ patch }) => patch));
}

/** The fields a `declared` block states that a measured row ALSO states — each is a warning, never silent. */
function declaredOverridesMeasured(declared: object | undefined, measured: readonly object[]): readonly ResolvedWarning[] {
  if (declared === undefined || measured.length === 0) {
    return [];
  }
  const measuredKeys = new Set(measured.flatMap((row) => Object.keys(row)));
  return Object.keys(declared)
    .filter((key) => measuredKeys.has(key))
    .map((field) => ({ code: "declared_overrides_measured", field, message: `declared.${field} overrides a dated measurement on this model` }));
}

/** An advertised arm whose route takes a reasoning token budget cannot unseat a budget mode a lower tier stated. */
function budgetOverEffortMode(record: CapabilityRecord, advertised: GenerationPatch): GenerationPatch {
  const reasoning = advertised.reasoning;
  const folded = valuesOf(record);
  if (folded.kind !== "generation" || folded.generation.reasoning.mode !== "budget" || reasoning?.mode === undefined || reasoning.supportsMaxTokens !== true) {
    return advertised;
  }
  const { mode: _catalogMode, ...rest } = reasoning;
  return { ...advertised, reasoning: rest };
}

function synthesizeGeneration(evidence: Evidence): SynthesizedRecord {
  const writer = new FoldWriter("generation", GENERATION_FLOOR);
  const declared = evidence.declared?.generation;
  const byTier = patchesByTier(evidence, (row) => row.generation, evidence.advertised as GenerationPatch | undefined, declared);
  const ladder: Record<LadderTier, readonly TierPatch<GenerationPatch>[]> = {
    ...byTier,
    "sibling-route": evidence.siblingRoute === undefined ? [] : [{ patch: evidence.siblingRoute, cite: SIBLING_ROUTE_CITE }],
  };
  for (const tier of FOLD_ORDER) {
    // A list that WAS read and carries no row for this model is a named miss a guessed floor below it can cite. A wire
    // that reads no list, or a mirror the warm could not fill, has no catalog to miss.
    if (tier === "advertised" && byTier.advertised.length === 0 && evidence.catalogRead) {
      writer.catalogMiss(CATALOG_SILENT_GENERATION);
    }
    for (const { patch, cite } of ladder[tier]) {
      writer.patch(tier, tier === "advertised" ? budgetOverEffortMode(writer.record(), patch) : patch, cite);
    }
  }
  return {
    record: withInputLimit(writer.record(), inFoldOrder(ladder)),
    warnings: declaredOverridesMeasured(declared, measuredPatches(byTier)),
  };
}

/** The input cap a vendor states only as the pair: window − max output. A row marks the rule `inputDerived`; an
 *  explicit `maxInputTokens` from any tier outranks it. The arithmetic needs BOTH halves stated: a guessed window or a
 *  guessed cap derives nothing, so the leaf stays unstated rather than invented (D68). */
function withInputLimit(record: CapabilityRecord, patches: readonly GenerationPatch[]): CapabilityRecord {
  if (record.kind !== "generation") {
    return record;
  }
  const explicit = patches.some((patch) => patch.context?.maxInputTokens !== undefined);
  const marked = patches.findLast((patch) => patch.context?.inputDerived !== undefined)?.context?.inputDerived === true;
  const window = winnerAt(record, ["context", "window"]);
  const cap = winnerAt(record, ["output", "maxTokens"]);
  const folded = valuesOf(record);
  if (explicit || !marked || window?.outcome !== "stated" || cap?.outcome !== "stated" || folded.kind !== "generation") {
    return record;
  }
  const maxInputTokens = Math.floor(folded.generation.context.window - folded.generation.output.maxTokens.max);
  return maxInputTokens > 0 ? derive(record, "input-limit", ["context", "maxInputTokens"], { value: maxInputTokens, outcome: "stated" }) : record;
}

function synthesizeEmbedding(evidence: Evidence): SynthesizedRecord {
  const writer = new FoldWriter("embedding", EMBEDDING_FLOOR);
  const declared = evidence.declared?.embedding;
  const byTier = patchesByTier(evidence, (row) => row.embedding, evidence.advertised as Partial<EmbeddingCapability> | undefined, declared);
  writeInFoldOrder(writer, { ...byTier, "sibling-route": NO_SIBLING });
  return { record: writer.record(), warnings: declaredOverridesMeasured(declared, measuredPatches(byTier)) };
}

function synthesizeRerank(evidence: Evidence): SynthesizedRecord {
  const writer = new FoldWriter("rerank", RERANK_FLOOR);
  const declared = evidence.declared?.rerank;
  const byTier = patchesByTier(evidence, (row) => row.rerank, evidence.advertised as Partial<RerankCapability> | undefined, declared);
  writeInFoldOrder(writer, { ...byTier, "sibling-route": NO_SIBLING });
  return { record: withMinimumWindow(writer.record()), warnings: declaredOverridesMeasured(declared, measuredPatches(byTier)) };
}

function measuredPatches<P>(byTier: Record<FoldTier, readonly TierPatch<P>[]>): readonly P[] {
  return byTier.measured.map(({ patch }) => patch);
}

/** Every patch into the record, lowest tier first, each filed under its tier with its row's cite. */
function writeInFoldOrder(writer: FoldWriter, byTier: Record<LadderTier, readonly TierPatch<Readonly<Record<string, unknown>>>[]>): void {
  for (const tier of FOLD_ORDER) {
    for (const { patch, cite } of byTier[tier]) {
      writer.patch(tier, patch, cite);
    }
  }
}

/** A reranker's pair window never sits below the room a pair's special tokens need. A raised guess stays a guess. */
function withMinimumWindow(record: CapabilityRecord): CapabilityRecord {
  const folded = valuesOf(record);
  if (record.kind !== "rerank" || folded.kind !== "rerank" || folded.rerank.maxInputTokens >= RERANK_MIN_WINDOW_TOKENS) {
    return record;
  }
  const outcome = winnerAt(record, ["maxInputTokens"])?.outcome === "estimated" ? "estimated" : "stated";
  return derive(record, "rerank-min-window", ["maxInputTokens"], { value: RERANK_MIN_WINDOW_TOKENS, outcome });
}

export function synthesizeCapability(kind: ModelKind, evidence: Evidence): SynthesizedRecord {
  switch (kind) {
    case "generation":
      return synthesizeGeneration(evidence);
    case "embedding":
      return synthesizeEmbedding(evidence);
    case "rerank":
      return synthesizeRerank(evidence);
    default:
      return assertNever(kind, "synthesizeCapability");
  }
}

export type { Evidence } from "../contract/capability.ts";
