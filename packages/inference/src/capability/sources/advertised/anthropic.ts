// The ADVERTISED tier from the Anthropic Models API: a model's window, output ceiling, image input, structured output,
// thinking modes and efforts as its own row lists them, so an id no curated row names still resolves its real limits.
//
// The API's `adaptive` thinking type is the one request spelling of two record modes: `adaptive` (thinks unless told
// not to) and `effort` (off until a turn asks). The list cannot tell them apart, so where the curated mode is one the
// listed types spell, the list states no mode and the curated one stands.

import type { CapabilityOverride, ReasoningMode } from "@orb/contracts/inference";
import type { EndpointModel } from "#contract";
import type { GenerationPatch } from "#src/contract/capability.ts";
import { isModelEffortLevel, MIN_OUTPUT_TOKENS, schemaShapes } from "./shared.ts";

/** The record modes each listed thinking type is the request spelling of. */
const ADAPTIVE_TYPE = "adaptive";
const MODES_OF_TYPE: Readonly<Record<string, readonly ReasoningMode[]>> = { [ADAPTIVE_TYPE]: ["adaptive", "effort"], enabled: ["budget"] };
const DISABLED_TYPE = "disabled";
const BETWEEN_TOOLS_TYPE = "between_tools";

type ListedRow = Pick<EndpointModel, "contextLength" | "maxCompletionTokens" | "input" | "structured" | "anthropic">;

function reasoningOf(types: readonly string[], efforts: readonly string[] | undefined, curatedMode: ReasoningMode | undefined): GenerationPatch["reasoning"] {
  const spelled = types.flatMap((type) => MODES_OF_TYPE[type] ?? []);
  if (spelled.length === 0) {
    return { mode: "none", enabled: false, mandatory: false };
  }
  const listedMode: ReasoningMode = types.includes(ADAPTIVE_TYPE) ? "adaptive" : "budget";
  // A model that takes neither off spelling thinks on every turn; one that takes only `between_tools` is turned off that way.
  const offs = [DISABLED_TYPE, BETWEEN_TOOLS_TYPE].filter((type) => types.includes(type));
  const levels = efforts?.filter(isModelEffortLevel);
  return {
    ...(curatedMode !== undefined && spelled.includes(curatedMode) ? {} : { mode: listedMode }),
    enabled: true,
    mandatory: offs.length === 0,
    ...(offs.length === 1 && offs[0] === BETWEEN_TOOLS_TYPE ? { offMode: "between-tools" } : {}),
    ...(levels === undefined || levels.length === 0 ? {} : { effortLevels: levels }),
  };
}

/** What one listed row states about its model, read beside the curated rows for this (model × route). */
export function advertisedFromAnthropic(entry: ListedRow, curated: readonly CapabilityOverride[]): GenerationPatch {
  const thinking = entry.anthropic;
  const curatedMode = curated.findLast((row) => row.generation?.reasoning?.mode !== undefined)?.generation?.reasoning?.mode;
  const cap = entry.maxCompletionTokens;
  const output: GenerationPatch["output"] = {
    ...(cap === null || cap === undefined ? {} : { maxTokens: { min: MIN_OUTPUT_TOKENS, max: cap } }),
    ...(entry.structured === undefined ? {} : { structured: schemaShapes(entry.structured) }),
  };
  return {
    ...(entry.contextLength === null ? {} : { context: { window: entry.contextLength } }),
    ...(Object.keys(output).length === 0 ? {} : { output }),
    ...(entry.input === undefined ? {} : { input: [...entry.input] }),
    ...(thinking?.thinkingTypes === undefined ? {} : { reasoning: reasoningOf(thinking.thinkingTypes, thinking.efforts, curatedMode) }),
  };
}
