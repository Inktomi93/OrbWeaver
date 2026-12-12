import type { CapabilityOverride, ModelCatalogEntry, SamplingCapability } from "@orb/contracts/inference";
import { MIN_OUTPUT_TOKENS } from "./shared.ts";

/** Native discovery refines shared model facts, without inventing a second model table. A listed sampler default bounds
 *  only a knob the curated set states: the list names `maxTemperature` for models that ignore temperature. A list that
 *  says a model thinks states it only where the curated rows name a thinking mode: the list names no mode, so over a row
 *  that allows none the cell would read enabled with nothing to send. */
export function advertisedFromGoogle(
  entry: Pick<ModelCatalogEntry, "contextLength" | "maxCompletionTokens" | "google">,
  curated: readonly CapabilityOverride[],
): NonNullable<CapabilityOverride["generation"]> {
  const knownSampling = curated.findLast((row) => row.generation?.sampling !== undefined)?.generation?.sampling ?? {};
  const { topK, topP, temperature, ...otherSampling } = knownSampling;
  const sampling: SamplingCapability = {
    ...otherSampling,
    ...(entry.google?.topK === undefined || topK === undefined ? {} : { topK }),
    ...(entry.google?.topP === undefined || topP === undefined ? {} : { topP }),
    ...(temperature === undefined
      ? {}
      : { temperature: entry.google?.maxTemperature === undefined ? temperature : { min: 0, max: entry.google.maxTemperature } }),
  };
  return {
    ...(entry.contextLength === null ? {} : { context: { window: entry.contextLength } }),
    ...(entry.maxCompletionTokens === null || entry.maxCompletionTokens === undefined
      ? {}
      : { output: { maxTokens: { min: MIN_OUTPUT_TOKENS, max: entry.maxCompletionTokens } } }),
    ...(entry.google === undefined ? {} : { sampling }),
    ...reasoningFrom(entry.google?.thinking, curated),
  };
}

// The list's thinking flag as a reasoning fragment: a model that does not think is stated off whole, and one that does is
// stated on only where the curated rows name a thinking mode for it to run in.
function reasoningFrom(
  thinking: boolean | undefined,
  curated: readonly CapabilityOverride[],
): Pick<NonNullable<CapabilityOverride["generation"]>, "reasoning"> {
  if (thinking === undefined) {
    return {};
  }
  if (!thinking) {
    return { reasoning: { mode: "none", enabled: false, mandatory: false, replay: "none" } };
  }
  const mode = curated.findLast((row) => row.generation?.reasoning?.mode !== undefined)?.generation?.reasoning?.mode;
  return mode !== undefined && mode !== "none" ? { reasoning: { enabled: true } } : {};
}
