// The funnel's resolved knobs and the structured plan → the V4 `LanguageModelV4CallOptions` slice every V4 wire
// spells the same way: the standardized sampler fields and the planned tools, tool choice and JSON response format.
// The reasoning spelling is the plan's (`packages/inference/src/plan/reasoning.ts`); what a wire spells differently beside
// it (vLLM's `top_k`/`min_p` via provider options) stays in that wire's own option builder.

import type { LanguageModelV4CallOptions, LanguageModelV4FunctionTool, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { ResolvedWarning, Wire } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { ResolvedChatKnobs, ResolvedSampling } from "#contract";
import type { PlannedResponseFormat, PlannedTool, StructuredPlan } from "#src/contract/structured.ts";
import { nativeFormatOf } from "#src/contract/structured.ts";

/** The standardized V4 sampler fields off the resolved sampling. The knobs V4 does not model are the wire's to spell
 *  (`spellSampling` in `packages/inference/src/plan/sampling.ts`); a wire whose capability states none of them sends none. */
export function standardSampling(sampling: ResolvedSampling, maxOutputTokens: number | undefined): Partial<LanguageModelV4CallOptions> {
  return {
    ...(sampling.temperature !== undefined ? { temperature: sampling.temperature } : {}),
    ...(sampling.topP !== undefined ? { topP: sampling.topP } : {}),
    ...(sampling.topK !== undefined ? { topK: sampling.topK } : {}),
    ...(sampling.frequencyPenalty !== undefined ? { frequencyPenalty: sampling.frequencyPenalty } : {}),
    ...(sampling.presencePenalty !== undefined ? { presencePenalty: sampling.presencePenalty } : {}),
    ...(sampling.seed !== undefined ? { seed: sampling.seed } : {}),
    ...(sampling.stop !== undefined ? { stopSequences: [...sampling.stop] } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
  };
}

// Order preserved — byte-stable request bodies, the prompt cache cares.
//
// `cacheControl` rides the LAST tool alone: the tool list is a large, stable prefix and Anthropic caches
// everything up to a breakpoint, so one marker at the end of the list caches the whole list. Only the anthropic
// converter reads it; the openai-compatible converter ignores an unknown per-tool provider option.
function functionTools(tools: readonly PlannedTool[], cacheLastTool: SharedV4ProviderOptions | undefined): LanguageModelV4FunctionTool[] {
  const last = tools.length - 1;
  // `reshapedPaths` is the plan's own note for the reply reader; the SDK tool goes out without it.
  return tools.map(({ reshapedPaths: _reader, ...tool }, index) => ({
    ...tool,
    ...(cacheLastTool !== undefined && index === last ? { providerOptions: cacheLastTool } : {}),
  }));
}

// The V4 JSON response format off the planned payload; the schema is already in the endpoint's subset.
function jsonResponseFormat(format: PlannedResponseFormat): NonNullable<LanguageModelV4CallOptions["responseFormat"]> {
  return {
    type: "json",
    schema: format.schema,
    name: format.name,
    ...(format.description !== undefined ? { description: format.description } : {}),
  };
}

/** The plan's tools, tool choice and native response format as V4 call options. A tool vehicle's payload already
 *  rides in `plan.tools`, so only a `response-format` payload sets `responseFormat`. */
export function plannedOptions(
  plan: StructuredPlan,
  opts: { readonly cacheLastTool?: SharedV4ProviderOptions | undefined } = {},
): Pick<LanguageModelV4CallOptions, "tools" | "toolChoice" | "responseFormat"> {
  const format = nativeFormatOf(plan);
  return {
    ...(plan.tools !== undefined ? { tools: functionTools(plan.tools, opts.cacheLastTool) } : {}),
    ...(plan.toolChoice !== undefined ? { toolChoice: plan.toolChoice } : {}),
    ...(format !== undefined ? { responseFormat: jsonResponseFormat(format) } : {}),
  };
}

/** The drop a wire whose body has no verbosity field reports for a turn that resolved a level; none otherwise. */
export function unsentVerbosity(knobs: Pick<ResolvedChatKnobs, "verbosity">, wire: Wire): readonly ResolvedWarning[] {
  return knobs.verbosity === undefined ? [] : [{ code: WARNING_CODE.verbosityDropped, message: `verbosity ignored: the ${wire} wire has no verbosity field` }];
}
