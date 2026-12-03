// The capability synthesis — ONE fold over the evidence bundle in `EVIDENCE_TIERS` order (§6.2), field-wise,
// then the family floor OR-ed in, then the per-kind floor beneath everything. `declared` WINS over a dated
// measurement WITH a `declared_overrides_measured` warning naming the field: the user's box is the truth
// about the user's box; a shipped measurement describes OUR probe of SOME deployment. Every arm is a PARTIAL
// (only the fields it states); nested objects (`reasoning`, `output`, `context`, `turns`, `tools`) merge one level deep;
// arrays replace — and so does `sampling`: it is the STATED SET of knobs a tier vouches for (§8.7 step 2:
// absent ⇒ not honoured; D68: absence is the fail-closed truth), and a patch grammar cannot express a measured
// ABSENCE. The case that fixes the rule: OpenRouter's catalog ADVERTISES `temperature` for
// anthropic/claude-opus-5 and strips it upstream, so the dated measured `{}` must beat the advertised range —
// under a one-level merge `{...advertised, ...{}}` never could. The same rule makes a connection's
// `declared.sampling` the WHOLE list it checkboxes.
//
// One exception to "a higher tier overrides": an `advertised` reasoning arm that states `supportsMaxTokens` does not
// replace a lower tier's `budget` mode. A catalog that spells every reasoning model `effort` says only that the
// route takes a token budget, never which mode the model thinks in (`budgetOverEffortMode`).

import type {
  CapabilityOverride,
  EmbeddingCapability,
  EvidenceTier,
  GenerationCapability,
  ModelKind,
  RerankCapability,
  ResolvedWarning,
} from "@orb/contracts/inference";
import {
  EMBEDDING_FLOOR,
  ESTIMABLE_TURNS,
  EVIDENCE_TIERS,
  GENERATION_FLOOR,
  RERANK_FLOOR,
  RERANK_MIN_WINDOW_TOKENS,
  TURNS_FLOOR,
} from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { Evidence, SynthesizedCapability } from "../contract/capability.ts";
import { assertNever } from "../contract/errors.ts";

import type { ModelFamily } from "../contract/runtime.ts";
import type { ExplanationTrace } from "./explain.ts";
import { applyFamilyFloor } from "./sources/family-floor.ts";

type GenerationPatch = NonNullable<CapabilityOverride["generation"]>;
/** A partial whose stated keys may ALSO be `undefined` — the shape a zod `.partial()` infers under
 *  `exactOptionalPropertyTypes`; `mergeFlat` skips those. */
type Patch<T> = { readonly [K in keyof T]?: T[K] | undefined };

/** The tiers that carry evidence rows. The two floors are code, applied outside the fold. */
type FoldTier = Exclude<EvidenceTier, "family-floor" | "kind-floor">;

/** The fold applies the lowest tier first, so a higher tier overrides it: the reverse of `EVIDENCE_TIERS`. */
const FOLD_ORDER: readonly FoldTier[] = EVIDENCE_TIERS.filter((tier): tier is FoldTier => tier !== "family-floor" && tier !== "kind-floor").toReversed();

/** One kind's patches per tier: `curated` and `measured` hold rows, `advertised` and `declared` one patch. The record
 *  type fails `tsc` when a tier joins the ladder without a source here. */
function patchesByTier<P extends object>(
  evidence: Evidence,
  armOf: (row: CapabilityOverride) => P | undefined,
  advertised: P | undefined,
  declared: P | undefined,
): Record<FoldTier, readonly P[]> {
  const present = (patch: P | undefined): patch is P => patch !== undefined;
  return {
    declared: [declared].filter(present),
    measured: (evidence.measured ?? []).map(armOf).filter(present),
    advertised: [advertised].filter(present),
    curated: (evidence.curated ?? []).map(armOf).filter(present),
  };
}

/** Every patch, lowest tier first. */
function inFoldOrder<P>(byTier: Record<FoldTier, readonly P[]>): readonly P[] {
  return FOLD_ORDER.flatMap((tier) => byTier[tier]);
}

/** The blocks that merge one level deep. `sampling` is deliberately NOT here (a stated set replaces — header).
 *  `tools` is: a catalog that only knows "this model takes tools" must not erase a curated sub-fact about them. */
const NESTED_GENERATION_KEYS = ["reasoning", "output", "context", "turns", "tools"] as const;

function mergeGeneration(base: GenerationCapability, patch: GenerationPatch | Partial<GenerationCapability> | undefined): GenerationCapability {
  if (patch === undefined) {
    return base;
  }
  const stated: Record<string, unknown> = { ...base };
  const cleared = new Set<string>();
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }
    // A stated absence (`tools: null`, the one nullable leaf of the override schema) removes the block.
    if (value === null) {
      cleared.add(key);
      continue;
    }
    if ((NESTED_GENERATION_KEYS as readonly string[]).includes(key) && typeof value === "object" && !Array.isArray(value)) {
      const existing = stated[key];
      stated[key] = { ...(typeof existing === "object" && existing !== null ? existing : {}), ...value };
      continue;
    }
    stated[key] = value;
  }
  const merged: Record<string, unknown> = Object.fromEntries(Object.entries(stated).filter(([key]) => !cleared.has(key)));
  mergeStructuredLimits(merged, base, patch);
  // A patch may open `turns` without every required cell: fill from the floor so the shape stays total.
  const turns = merged["turns"];
  if (typeof turns === "object" && turns !== null) {
    merged["turns"] = { ...TURNS_FLOOR, ...turns };
  }
  return merged as GenerationCapability;
}

// `output.structuredLimits` is a table of independent ceilings: a tier that states one keeps the others.
function mergeStructuredLimits(merged: Record<string, unknown>, base: GenerationCapability, patch: GenerationPatch | Partial<GenerationCapability>): void {
  const limits = { ...base.output.structuredLimits, ...patch.output?.structuredLimits };
  if (Object.keys(limits).length > 0) {
    const output = merged["output"];
    merged["output"] = { ...(isPlainObject(output) ? output : {}), structuredLimits: limits };
  }
}

function mergeFlat<T extends object>(base: T, patch: Patch<T> | undefined): T {
  if (patch === undefined) {
    return base;
  }
  const merged: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged as T;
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
function budgetOverEffortMode(base: GenerationCapability, advertised: GenerationPatch): GenerationPatch {
  const reasoning = advertised.reasoning;
  if (base.reasoning.mode !== "budget" || reasoning?.mode === undefined || reasoning.supportsMaxTokens !== true) {
    return advertised;
  }
  const { mode: _catalogMode, ...rest } = reasoning;
  return { ...advertised, reasoning: rest };
}

function synthesizeGeneration(family: ModelFamily, evidence: Evidence, trace?: ExplanationTrace): SynthesizedCapability {
  let capability = GENERATION_FLOOR;
  trace?.floor(capability);
  const declared = evidence.declared?.generation;
  const byTier = patchesByTier(evidence, (row) => row.generation, evidence.advertised as GenerationPatch | undefined, declared);
  const patches = inFoldOrder(byTier);
  for (const tier of FOLD_ORDER) {
    // A list that WAS read and carries no row for this model is a named miss a guessed floor below it can cite. A wire
    // that reads no list, or a mirror the warm could not fill, has no catalog to miss.
    if (tier === "advertised" && byTier.advertised.length === 0 && evidence.catalogRead) {
      trace?.catalogMiss();
    }
    for (const patch of byTier[tier]) {
      const applied = tier === "advertised" ? budgetOverEffortMode(capability, patch) : patch;
      capability = mergeGeneration(capability, applied);
      trace?.patch(tier, capability, applied);
    }
  }
  // The window is ESTIMATED unless the tier whose window won the fold stated it rather than assumed it: a
  // server's floor for a window it does not state replaces a curated trained maximum but stays a guess.
  const windowSetters = patches.map((patch) => patch.context).filter((context) => context?.window !== undefined);
  const windowStated = windowSetters.length > 0 && windowSetters.at(-1)?.windowEstimated !== true;
  capability = { ...capability, context: { ...capability.context, ...(windowStated ? { windowEstimated: undefined } : { windowEstimated: true }) } };
  if (capability.context.windowEstimated === undefined) {
    const { windowEstimated: _dropped, ...rest } = capability.context;
    capability = { ...capability, context: rest };
  }
  // The output cap is ESTIMATED on the same terms: the floor's figure stands only when no tier stated one.
  const capStated = patches.some((patch) => patch.output?.maxTokens !== undefined);
  const { maxTokensEstimated: _priorCapFlag, ...output } = capability.output;
  capability = { ...capability, output: capStated ? output : { ...output, maxTokensEstimated: true } };
  capability = withInputLimit(capability, patches, windowStated, capStated);
  capability = withDeclaredLimits(capability, declared);
  capability = withTurnsProvenance(
    capability,
    patches.map((patch) => patch.turns),
  );
  const floored = applyFamilyFloor(family, capability);
  trace?.stageGeneration("family-floor", capability, floored);
  const gated = withDeclaredNoTools(floored, declared);
  trace?.stageGeneration("declared", floored, gated);
  return {
    capability: { kind: "generation", generation: gated },
    warnings: declaredOverridesMeasured(declared, byTier.measured),
  };
}

/** The input cap and its provenance (4639/4643). A vendor that states only the pair — total context and max output —
 *  states the input limit too: window − output. A row marks that rule `inputDerived`; an explicit `maxInputTokens`
 *  from any tier outranks it and clears the mark. The arithmetic needs BOTH halves stated: a guessed window or a
 *  guessed cap derives nothing, so the leaf stays unstated rather than invented (D68). */
function withInputLimit(
  capability: GenerationCapability,
  patches: readonly GenerationPatch[],
  windowStated: boolean,
  capStated: boolean,
): GenerationCapability {
  const explicit = patches.some((patch) => patch.context?.maxInputTokens !== undefined);
  const { inputDerived: marked, ...context } = capability.context;
  if (explicit || marked !== true || !windowStated || !capStated) {
    return marked === undefined ? capability : { ...capability, context };
  }
  const maxInputTokens = Math.floor(context.window - capability.output.maxTokens.max);
  return maxInputTokens > 0 ? { ...capability, context: { ...context, maxInputTokens, inputDerived: true } } : { ...capability, context };
}

/** Marks the limits the user's own `declared` block states, which the fold lets win over every other tier. A declared
 *  window the block itself marks estimated stays a guess. The marks are the fold's alone, so a stored one is dropped. */
function withDeclaredLimits(capability: GenerationCapability, declared: GenerationPatch | undefined): GenerationCapability {
  const { windowDeclared: _priorWindow, ...context } = capability.context;
  const { maxTokensDeclared: _priorCap, ...output } = capability.output;
  const windowDeclared = declared?.context?.window !== undefined && context.windowEstimated !== true;
  return {
    ...capability,
    context: windowDeclared ? { ...context, windowDeclared } : context,
    output: declared?.output?.maxTokens === undefined ? output : { ...output, maxTokensDeclared: true },
  };
}
/** The `turns` cells still on the floor's guess: a cell is STATED when any tier's patch names it (a patch that
 *  opens `turns` is filled from the floor, so the merged block alone cannot tell). */
function withTurnsProvenance(capability: GenerationCapability, patches: readonly (GenerationPatch["turns"] | undefined)[]): GenerationCapability {
  const { turnsEstimated: _prior, ...rest } = capability;
  const estimated = ESTIMABLE_TURNS.filter((cell) => !patches.some((patch) => patch?.[cell] !== undefined));
  return estimated.length === 0 ? rest : { ...rest, turnsEstimated: [...estimated] };
}

/** The family floor ORs tools back in after the fold; a connection that declares its model takes none is the
 *  user's box, so that statement stands over the floor too (§6.2: declared is the top tier). */
function withDeclaredNoTools(capability: GenerationCapability, declared: GenerationPatch | undefined): GenerationCapability {
  if (declared?.tools !== null) {
    return capability;
  }
  const { tools: _dropped, ...rest } = capability;
  return rest;
}

function synthesizeEmbedding(evidence: Evidence): SynthesizedCapability {
  let capability = EMBEDDING_FLOOR;
  const declared = evidence.declared?.embedding;
  const byTier = patchesByTier(evidence, (row) => row.embedding, evidence.advertised as Partial<EmbeddingCapability> | undefined, declared);
  const patches = inFoldOrder(byTier);
  for (const patch of patches) {
    capability = mergeFlat(capability, patch);
  }
  // As for a chat window: the tier whose input limit won the fold decides whether it is stated or a server's floor.
  const windowSetters = patches.filter((patch) => patch.maxInputTokens !== undefined);
  const stated = windowSetters.length > 0 && windowSetters.at(-1)?.windowEstimated !== true;
  // The width is ESTIMATED when only the floor stated it — a guessed width must never read as a fit.
  const dimsStated = patches.some((patch) => patch.dims !== undefined);
  const { windowEstimated: _dropped, dimsEstimated: _priorDimsFlag, ...rest } = capability;
  return {
    capability: {
      kind: "embedding",
      embedding: { ...rest, ...(stated ? {} : { windowEstimated: true }), ...(dimsStated ? {} : { dimsEstimated: true }) },
    },
    warnings: declaredOverridesMeasured(declared, byTier.measured),
  };
}

function synthesizeRerank(evidence: Evidence): SynthesizedCapability {
  let capability = RERANK_FLOOR;
  const declared = evidence.declared?.rerank;
  const byTier = patchesByTier(evidence, (row) => row.rerank, evidence.advertised as Partial<RerankCapability> | undefined, declared);
  const patches = inFoldOrder(byTier);
  for (const patch of patches) {
    capability = mergeFlat(capability, patch);
  }
  // As for an embedder: the tier whose pair window won the fold decides whether it is stated or a floor.
  const windowSetters = patches.filter((patch) => patch.maxInputTokens !== undefined);
  const stated = windowSetters.length > 0 && windowSetters.at(-1)?.windowEstimated !== true;
  const { windowEstimated: _dropped, ...merged } = capability;
  const rest = { ...merged, maxInputTokens: Math.max(merged.maxInputTokens, RERANK_MIN_WINDOW_TOKENS) };
  return {
    capability: { kind: "rerank", rerank: stated ? rest : { ...rest, windowEstimated: true } },
    warnings: declaredOverridesMeasured(declared, byTier.measured),
  };
}

export function synthesizeCapability(kind: ModelKind, family: ModelFamily, evidence: Evidence, trace?: ExplanationTrace): SynthesizedCapability {
  switch (kind) {
    case "generation":
      return synthesizeGeneration(family, evidence, trace);
    case "embedding":
      return synthesizeEmbedding(evidence);
    case "rerank":
      return synthesizeRerank(evidence);
    default:
      return assertNever(kind, "synthesizeCapability");
  }
}

export type { Evidence, SynthesizedCapability } from "../contract/capability.ts";
