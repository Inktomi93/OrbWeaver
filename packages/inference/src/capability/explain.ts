// The resolver's own fact trace: the fold and every post-synthesis floor append what they did, so
// `resolveExplain` reports the decision path that produced a turn's values instead of re-deriving it from the
// finished capability. One trace belongs to ONE capability; the baseline fold never feeds it.

import { isDeepStrictEqual } from "node:util";
import type {
  Capability,
  CapabilityFact,
  CapabilityOverride,
  EvidenceTier,
  ExplainedFact,
  FactAttemptOutcome,
  FactSource,
  GenerationCapability,
  ReasoningCapability,
  SamplingCapability,
  StructuredShape,
  ToolsCapability,
  TurnsCapability,
} from "@orb/contracts/inference";
import { TURNS_FLOOR } from "@orb/contracts/inference";

type GenerationPatch = NonNullable<CapabilityOverride["generation"]>;
type FoldTier = Exclude<EvidenceTier, "family-floor" | "kind-floor">;

/** What one stage left a fact at. `null` is a stated absence (`tools: null`) or a consulted source with no
 *  row (`catalog-miss`); `finish` turns the order into the wire shape with its `won` mark. */
interface Attempt<Value> {
  readonly source: FactSource;
  readonly outcome: FactAttemptOutcome;
  readonly value: Value | null;
}

/** The seven generation facts as the trace compares them: marks (`windowEstimated`, `settable`, …) are the final
 *  capability's own, never a stage's, so they cannot mask a stage that changed only a mark. */
interface RawFacts {
  readonly window: number;
  readonly maxOutput: number;
  readonly samplers: SamplingCapability;
  readonly tools: ToolsCapability | null;
  readonly structured: StructuredShape[] | null;
  readonly reasoning: ReasoningCapability;
  readonly turns: TurnsCapability;
}

function rawFactsOf(generation: GenerationCapability): RawFacts {
  return {
    window: generation.context.window,
    maxOutput: generation.output.maxTokens.max,
    samplers: generation.sampling,
    tools: generation.tools ?? null,
    structured: generation.output.structured ?? null,
    reasoning: generation.reasoning,
    turns: generation.turns ?? TURNS_FLOOR,
  };
}

/** The facts a patch STATES (its own keys), which is not the same as the facts it changes: a declaration that
 *  restates the fold's number still wins the fact. */
function statedFacts(patch: GenerationPatch): ReadonlySet<CapabilityFact> {
  const stated = new Set<CapabilityFact>();
  if (patch.context?.window !== undefined) {
    stated.add("window");
  }
  if (patch.output?.maxTokens !== undefined) {
    stated.add("maxOutput");
  }
  if (patch.sampling !== undefined) {
    stated.add("samplers");
  }
  if (patch.tools !== undefined) {
    stated.add("tools");
  }
  if (patch.output?.structured !== undefined) {
    stated.add("structured");
  }
  if (patch.reasoning !== undefined) {
    stated.add("reasoning");
  }
  if (patch.turns !== undefined) {
    stated.add("turns");
  }
  return stated;
}

export class ExplanationTrace {
  private readonly window: Attempt<number>[] = [];
  private readonly maxOutput: Attempt<number>[] = [];
  private readonly samplers: Attempt<SamplingCapability>[] = [];
  private readonly tools: Attempt<ToolsCapability>[] = [];
  private readonly structured: Attempt<StructuredShape[]>[] = [];
  private readonly reasoning: Attempt<ReasoningCapability>[] = [];
  private readonly turns: Attempt<TurnsCapability>[] = [];

  /** The per-kind floor: the value every fact starts at, before any evidence. */
  floor(floor: GenerationCapability): void {
    this.window.push({ source: "kind-floor", outcome: "stated", value: floor.context.window });
    this.maxOutput.push({ source: "kind-floor", outcome: "stated", value: floor.output.maxTokens.max });
    this.samplers.push({ source: "kind-floor", outcome: "stated", value: floor.sampling });
    this.tools.push({ source: "kind-floor", outcome: "stated", value: floor.tools ?? null });
    this.structured.push({ source: "kind-floor", outcome: "stated", value: floor.output.structured ?? null });
    this.reasoning.push({ source: "kind-floor", outcome: "stated", value: floor.reasoning });
    this.turns.push({ source: "kind-floor", outcome: "stated", value: floor.turns ?? TURNS_FLOOR });
  }

  /** The advertised tier was consulted and the model list carries no row for this model: record the miss at the
   *  tier's place in the fold, so a guessed number below it can name why it is standing. */
  catalogMiss(): void {
    this.window.push({ source: "advertised", outcome: "catalog-miss", value: null });
    this.maxOutput.push({ source: "advertised", outcome: "catalog-miss", value: null });
    this.samplers.push({ source: "advertised", outcome: "catalog-miss", value: null });
    this.tools.push({ source: "advertised", outcome: "catalog-miss", value: null });
    this.structured.push({ source: "advertised", outcome: "catalog-miss", value: null });
    this.reasoning.push({ source: "advertised", outcome: "catalog-miss", value: null });
    // `turns` gets no miss: a catalog never advertises turn cells, so its silence is not evidence about them.
  }

  /** One applied fold patch, with the capability AFTER it merged (a nested block keeps the cells below it). */
  patch(tier: FoldTier, after: GenerationCapability, patch: GenerationPatch): void {
    const stated = statedFacts(patch);
    const facts = rawFactsOf(after);
    if (stated.has("window")) {
      this.window.push({ source: tier, outcome: "stated", value: facts.window });
    }
    if (stated.has("maxOutput")) {
      this.maxOutput.push({ source: tier, outcome: "stated", value: facts.maxOutput });
    }
    if (stated.has("samplers")) {
      this.samplers.push({ source: tier, outcome: "stated", value: facts.samplers });
    }
    if (stated.has("tools")) {
      this.tools.push({ source: tier, outcome: "stated", value: facts.tools });
    }
    if (stated.has("structured")) {
      this.structured.push({ source: tier, outcome: "stated", value: facts.structured });
    }
    if (stated.has("reasoning")) {
      this.reasoning.push({ source: tier, outcome: "stated", value: facts.reasoning });
    }
    if (stated.has("turns")) {
      this.turns.push({ source: tier, outcome: "stated", value: facts.turns });
    }
  }

  /** One post-synthesis stage: a fact is recorded only where the stage changed it. */
  stage(source: FactSource, before: Capability, after: Capability): void {
    if (before.kind !== "generation" || after.kind !== "generation") {
      return;
    }
    this.stageGeneration(source, before.generation, after.generation);
  }

  stageGeneration(source: FactSource, before: GenerationCapability, after: GenerationCapability): void {
    const from = rawFactsOf(before);
    const to = rawFactsOf(after);
    if (from.window !== to.window) {
      this.window.push({ source, outcome: "stated", value: to.window });
    }
    if (from.maxOutput !== to.maxOutput) {
      this.maxOutput.push({ source, outcome: "stated", value: to.maxOutput });
    }
    if (!isDeepStrictEqual(from.samplers, to.samplers)) {
      this.samplers.push({ source, outcome: "stated", value: to.samplers });
    }
    if (!isDeepStrictEqual(from.tools, to.tools)) {
      this.tools.push({ source, outcome: "stated", value: to.tools });
    }
    if (!isDeepStrictEqual(from.structured, to.structured)) {
      this.structured.push({ source, outcome: "stated", value: to.structured });
    }
    if (!isDeepStrictEqual(from.reasoning, to.reasoning)) {
      this.reasoning.push({ source, outcome: "stated", value: to.reasoning });
    }
    if (!isDeepStrictEqual(from.turns, to.turns)) {
      this.turns.push({ source, outcome: "stated", value: to.turns });
    }
  }

  /** The wire record: each fact's attempts in application order, the last one that STATED a value winning, beside
   *  the final value the capability holds (marks included). A consulted source with no answer never wins: the
   *  number standing under it is the one a source stated. A non-generation kind has no generation facts. */
  finish(capability: Capability): readonly ExplainedFact[] {
    if (capability.kind !== "generation") {
      return [];
    }
    const generation = capability.generation;
    return [
      {
        fact: "window",
        attempts: withWinner(this.window),
        value: {
          window: generation.context.window,
          estimated: generation.context.windowEstimated === true,
          declared: generation.context.windowDeclared === true,
          ...(generation.context.settable === undefined ? {} : { settableMax: generation.context.settable.max }),
          sendsWindow: generation.context.sendsWindow === true,
        },
      },
      {
        fact: "maxOutput",
        attempts: withWinner(this.maxOutput),
        value: {
          max: generation.output.maxTokens.max,
          estimated: generation.output.maxTokensEstimated === true,
          declared: generation.output.maxTokensDeclared === true,
        },
      },
      { fact: "samplers", attempts: withWinner(this.samplers), value: generation.sampling },
      { fact: "tools", attempts: withWinner(this.tools), value: generation.tools ?? null },
      { fact: "structured", attempts: withWinner(this.structured), value: generation.output.structured ?? null },
      { fact: "reasoning", attempts: withWinner(this.reasoning), value: generation.reasoning },
      {
        fact: "turns",
        attempts: withWinner(this.turns),
        value: { ...(generation.turns ?? TURNS_FLOOR), estimated: [...(generation.turnsEstimated ?? [])] },
      },
    ];
  }
}

function withWinner<Value>(attempts: readonly Attempt<Value>[]): readonly (Attempt<Value> & { readonly won: boolean })[] {
  const winner = attempts.findLastIndex((attempt) => attempt.outcome === "stated");
  return attempts.map((attempt, index) => ({ ...attempt, won: index === winner }));
}
