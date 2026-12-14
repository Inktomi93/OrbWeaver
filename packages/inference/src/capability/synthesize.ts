// The capability synthesis: ONE fold over the evidence bundle in `EVIDENCE_TIERS` order, written into the fact record
// (`packages/inference/src/capability/record.ts`), which is its only output.
// The kind floor seeds every leaf as a guess; each tier's patch adds an attempt on every leaf it states, at the granularity `LEAF_GRANULARITY` declares. `declared` WINS over a dated
// measurement WITH a `declared_overrides_measured` warning naming the field: the user's box is the truth about the
// user's box; a shipped measurement describes OUR probe of SOME deployment.
//
// `sampling` is one fact: it is the STATED SET of knobs a tier vouches for (absent means not honoured; absence is the
// fail-closed truth, D68), and a patch grammar cannot express a measured ABSENCE. The case that fixes the
// rule: OpenRouter's catalog ADVERTISES `temperature` for anthropic/claude-opus-5 and strips it upstream, so the dated
// measured `{}` must beat the advertised range. The same rule makes a connection's `declared.sampling` the WHOLE list
// it checkboxes.
//
// One exception to "a higher tier overrides": an `advertised` reasoning arm that states `supportsMaxTokens` does not
// replace a lower tier's `budget` mode. A catalog that spells every reasoning model `effort` says only that the route
// takes a token budget, never which mode the model thinks in (`lowerTierModeKept`).
//
// Two leaves are derived after the fold, each an attempt from its derivation stage: the input cap a row derives
// (`derive: ["input-limit"]`, window − output from two stated halves), and a reranker's minimum pair window.

import type {
  BlockKeys,
  CapabilityBlockName,
  CapabilityOverride,
  EvidenceTier,
  GenerationCapability,
  ModelKind,
  TurnsCapability,
} from "@orb/contracts/inference";
import { EMBEDDING_FLOOR, EVIDENCE_TIERS, GENERATION_FLOOR, RERANK_FLOOR, RERANK_MIN_WINDOW_TOKENS, sameKeys } from "@orb/contracts/inference";
import { everyMember } from "@orb/kit/guards";
import type { ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import type { Evidence, GenerationPatch, LeafPick, SiblingStatement, Stated } from "../contract/capability.ts";
import { LEAF_PICKS } from "../contract/capability.ts";
import { assertNever } from "../contract/errors.ts";
import type { CapabilityRecord, PatchStatement } from "./record.ts";
import { derive, FoldWriter, statedLeafKeys, valuesOf, winnerAt } from "./record.ts";
import { SIBLING_ROUTE_CITE } from "./sources/sibling-route/openrouter.ts";

// The tiers that carry evidence rows. The kind floor is code, seeded before the fold.
type FoldTier = Exclude<EvidenceTier, "kind-floor">;

// The tiers a connection's evidence rows fill; `sibling-route` is read from another route's listing, generation only.
type RowTier = Exclude<FoldTier, "sibling-route">;

// The fold applies the lowest tier first, so a higher tier overrides it: the reverse of the ladder, without the kind floor
// that is seeded, never folded.
const FOLD_ORDER: readonly FoldTier[] = EVIDENCE_TIERS.filter((tier): tier is FoldTier => tier !== "kind-floor").toReversed();

// The turn cells a model list's row can state: a local server's list states its prefill (the OpenAI-compatible
// reader) and a router's provider list its implicit cache (the OpenRouter reader).
type ListedTurnCell = "assistantPrefill" | "providerImplicitPromptCache";

// The generation leaves a model list's row never states, so a missing row is no miss about them. Every other turn cell
// is named, so a new cell fails `tsc` here until it is answered.
const CATALOG_SILENT_GENERATION: readonly BlockKeys<GenerationCapability>[] = everyMember<Exclude<keyof TurnsCapability, ListedTurnCell>>()([
  "midConversationSystem",
  "historySystemRows",
  "roleHandlingFloor",
  "explicitPromptCache",
  "promptCacheFormat",
  "promptCacheRetentions",
  "promptCacheKey",
  "requestAutomaticPromptCache",
  "disablesImplicitPromptCache",
  "cacheRetentionRefresh",
  "cacheRetentionSeconds",
  "longCacheRetentionSeconds",
  "cacheMinTokens",
  "fixedCacheTtl",
  "marksUnderCacheMinimum",
  "promptCacheDefaultEnabled",
  "cacheMarkersBillPayAsYouGo",
  "clearAt",
  "formatRefusedWithPrefill",
]).map((cell) => ["turns", cell] as const);

// A sibling statement found only under the model's key states every leaf it copied as a guess.
function siblingGuesses({ patch, exact }: SiblingStatement): readonly LeafPick[] {
  return exact ? [] : statedLeafKeys("generation", patch).map((keys): LeafPick => ({ keys }));
}

// The sibling-route tier is generation-only: an embedding or rerank leaf is hashed into a persisted generation id, so a
// value copied from another route would move a live vector space.
const NO_SIBLING: readonly never[] = [];

/** What the fold hands the resolver: the record, and the warnings the fold raised. */
export interface SynthesizedRecord {
  readonly record: CapabilityRecord;
  readonly warnings: readonly ScrubbedWarning[];
}

// One patch, with the cite of the evidence row it came from and the leaves its source states only as a guess. A
// list's arm and a declaration are no row.
interface TierPatch<P> extends PatchStatement {
  readonly patch: P;
}

// One kind's patches per tier: `curated` and `measured` hold rows, `advertised` the list's patch then the patch a second
// list of the same source decided under that list's cite, and `declared` the connection's own patches, lowest first.
// The record type fails `tsc` when a tier joins the ladder without a source here.
function patchesByTier<P extends object>(
  evidence: Evidence,
  armOf: (row: CapabilityOverride) => P | undefined,
  advertised: Stated<P> | undefined,
  declared: readonly (P | undefined)[],
): Record<RowTier, readonly TierPatch<P>[]> {
  const uncited = (patch: P | undefined): TierPatch<P>[] => (patch === undefined ? [] : [{ patch }]);
  const cited = (row: CapabilityOverride): TierPatch<P>[] => {
    const patch = armOf(row);
    if (patch === undefined) {
      return [];
    }
    return row.evidence === undefined ? [{ patch }] : [{ patch, cite: row.evidence }];
  };
  return {
    declared: declared.flatMap(uncited),
    measured: (evidence.measured ?? []).flatMap(cited),
    advertised:
      advertised === undefined
        ? []
        : [
            { patch: advertised.patch, guesses: advertised.guesses },
            ...(advertised.cited === undefined ? [] : [{ patch: advertised.cited.patch, cite: advertised.cited.cite }]),
          ],
    curated: (evidence.curated ?? []).flatMap(cited),
  };
}

// Every patch, lowest tier first.
function inFoldOrder<P>(byTier: Record<FoldTier, readonly TierPatch<P>[]>): readonly P[] {
  return FOLD_ORDER.flatMap((tier) => byTier[tier].map(({ patch }) => patch));
}

// The facts a `declared` block states that a measured row ALSO states, leaf by leaf: each is a warning, never silent. A
// declared window beside a measured output cap overlaps nowhere, though both sit under one block key.
function declaredOverridesMeasured(
  block: CapabilityBlockName,
  declared: readonly (object | undefined)[],
  measured: readonly object[],
): readonly ScrubbedWarning[] {
  if (measured.length === 0) {
    return [];
  }
  const measuredLeaves = measured.flatMap((row) => statedLeafKeys(block, row));
  const declaredLeaves = declared.flatMap((patch) => (patch === undefined ? [] : statedLeafKeys(block, patch)));
  return declaredLeaves
    .filter((leaf, index) => declaredLeaves.findIndex((other) => sameKeys(other, leaf)) === index)
    .filter((leaf) => measuredLeaves.some((other) => sameKeys(other, leaf)))
    .map((leaf) => ({
      code: "declared_overrides_measured",
      leaf: leaf.map((key) => quotedText(key, NO_PROVIDER_SECRETS)),
      message: quotedText(`declared ${leaf.join(" ")} overrides a dated measurement on this model`, NO_PROVIDER_SECRETS),
    }));
}

// A catalog that only guesses a model's reasoning mode cannot unseat a lower tier's adaptive or budget mode, and no
// advertised mode unseats a budget mode where its route takes a reasoning token budget.
function keepsLowerTierMode(
  lower: GenerationCapability["reasoning"]["mode"],
  advertised: NonNullable<GenerationPatch["reasoning"]>,
  guesses: readonly LeafPick[],
): boolean {
  const guessed = guesses.some((pick) => sameKeys(pick.keys, LEAF_PICKS.reasoningMode.keys));
  return ((lower === "adaptive" || lower === "budget") && guessed) || (lower === "budget" && advertised.supportsMaxTokens === true);
}

function lowerTierModeKept(record: CapabilityRecord, advertised: GenerationPatch, guesses: readonly LeafPick[]): GenerationPatch {
  const reasoning = advertised.reasoning;
  const folded = valuesOf(record);
  if (folded.kind !== "generation" || reasoning?.mode === undefined || !keepsLowerTierMode(folded.generation.reasoning.mode, reasoning, guesses)) {
    return advertised;
  }
  const { mode: _catalogMode, ...rest } = reasoning;
  return { ...advertised, reasoning: rest };
}

function synthesizeGeneration(evidence: Evidence): SynthesizedRecord {
  const writer = new FoldWriter("generation", GENERATION_FLOOR);
  const declared = (evidence.declared ?? []).map((patch) => patch.generation);
  const byTier = patchesByTier(evidence, (row) => row.generation, evidence.advertised?.kind === "generation" ? evidence.advertised : undefined, declared);
  const sibling = evidence.siblingRoute;
  const ladder: Record<FoldTier, readonly TierPatch<GenerationPatch>[]> = {
    ...byTier,
    "sibling-route": sibling === undefined ? [] : [{ patch: sibling.patch, cite: SIBLING_ROUTE_CITE, guesses: siblingGuesses(sibling) }],
  };
  for (const tier of FOLD_ORDER) {
    // A list that WAS read and carries no generation row for this model is a named miss a guessed floor below it can cite. A wire
    // that reads no list, or a mirror the warm could not fill, has no catalog to miss.
    if (tier === "advertised" && byTier.advertised.length === 0 && evidence.catalogRead) {
      writer.catalogMiss(CATALOG_SILENT_GENERATION);
    }
    for (const { patch, ...filed } of ladder[tier]) {
      writer.patch(tier, tier === "advertised" ? lowerTierModeKept(writer.record(), patch, filed.guesses ?? []) : patch, filed);
    }
  }
  return {
    record: withDerivedInputLimit(writer.record(), inFoldOrder(ladder), [...(evidence.curated ?? []), ...(evidence.measured ?? [])]),
    warnings: declaredOverridesMeasured("generation", declared, measuredPatches(byTier)),
  };
}

// The input cap a vendor states only as the pair: window − max output, an `input-limit` attempt of its own. A row
// names the rule (`derive`); an explicit `maxInputTokens` from any tier outranks it. The arithmetic needs BOTH halves
// stated: a guessed window or a guessed cap derives nothing, so the leaf stays unstated rather than invented (D68).
function withDerivedInputLimit(record: CapabilityRecord, patches: readonly GenerationPatch[], rows: readonly CapabilityOverride[]): CapabilityRecord {
  if (record.kind !== "generation") {
    return record;
  }
  const explicit = patches.some((patch) => patch.context?.maxInputTokens !== undefined);
  const marked = rows.some((row) => row.derive?.includes("input-limit") === true);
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
  const declared = (evidence.declared ?? []).map((patch) => patch.embedding);
  const byTier = patchesByTier(evidence, (row) => row.embedding, evidence.advertised?.kind === "embedding" ? evidence.advertised : undefined, declared);
  writeInFoldOrder(writer, { ...byTier, "sibling-route": NO_SIBLING });
  return { record: writer.record(), warnings: declaredOverridesMeasured("embedding", declared, measuredPatches(byTier)) };
}

function synthesizeRerank(evidence: Evidence): SynthesizedRecord {
  const writer = new FoldWriter("rerank", RERANK_FLOOR);
  const declared = (evidence.declared ?? []).map((patch) => patch.rerank);
  const byTier = patchesByTier(evidence, (row) => row.rerank, evidence.advertised?.kind === "rerank" ? evidence.advertised : undefined, declared);
  writeInFoldOrder(writer, { ...byTier, "sibling-route": NO_SIBLING });
  return { record: withMinimumWindow(writer.record()), warnings: declaredOverridesMeasured("rerank", declared, measuredPatches(byTier)) };
}

function measuredPatches<P>(byTier: Record<RowTier, readonly TierPatch<P>[]>): readonly P[] {
  return byTier.measured.map(({ patch }) => patch);
}

// Every patch into the record, lowest tier first, each filed under its tier with its row's cite.
function writeInFoldOrder(writer: FoldWriter, byTier: Record<FoldTier, readonly TierPatch<Readonly<Record<string, unknown>>>[]>): void {
  for (const tier of FOLD_ORDER) {
    for (const { patch, ...filed } of byTier[tier]) {
      writer.patch(tier, patch, filed);
    }
  }
}

// A reranker's pair window never sits below the room a pair's special tokens need. A raised guess stays a guess.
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
      return assertNever(kind, ownText`synthesizeCapability`);
  }
}
