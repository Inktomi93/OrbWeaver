import type { CapabilityOverride, ModelCatalogEntry, SamplingCapability } from "@orb/contracts/inference";
import { MIN_OUTPUT_TOKENS } from "./shared.ts";

/** Native discovery refines shared model facts, without inventing a second model table. A listed sampler default bounds
 *  only a knob the curated set states: the list names `maxTemperature` for models that ignore temperature. */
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
    ...(entry.google?.thinking === undefined
      ? {}
      : { reasoning: entry.google.thinking ? { enabled: true } : { mode: "none", enabled: false, mandatory: false, replay: "none" } }),
  };
}
