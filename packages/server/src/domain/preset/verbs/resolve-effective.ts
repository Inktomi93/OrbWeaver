// verb: resolveEffective — the generation funnel PROJECTED for the editor (redesign §4.3 / D5, F9). The deck
// must show what the NEXT TURN WILL ACTUALLY SEND, and the funnel resolves server-side; before this verb the
// editor had no honest source for it and the quality-fed defaults were invisible.
//
// ONE HOME, TWO CONSUMERS: the value of every knob below comes from `resolveChat(params, capability, { wire,
// posture })` — literally the call every chat runner makes once per turn (`funnel/resolve-chat`) — and the
// LABEL that says which rung produced it is `effectiveKnobReadings`, which lives beside the funnel because a
// build step's trace record asks the same question of the same call. This verb resolves NO policy of its
// own: `QUALITY_SAMPLING`/`QUALITY_EFFORT` are read for the LABEL only, never to compute a value.
//
// WHAT EACH CONTROL CAN DO is the connection's answer (`resolvePresetCarriage`): the same planners a turn runs, asked on
// every route the connection offers, so the deck shows a control exactly where some route carries it.
//
// Read-only: no write, no audit, no event.

import type { GenerationCapability } from "@orb/contracts/inference";
import { maxOutputCoversThinking, requireGenerationRead, windowForPreset } from "@orb/contracts/inference";
import type { EffectivePreset, QualityMapping, QualityMappingEntry, UserIntent } from "@orb/contracts/preset";
import { parsePromptConfig, QUALITY_EFFORT, QUALITY_SAMPLING, statedIntent } from "@orb/contracts/preset";
import { effectiveKnobReadings, postureOfTask, resolveCachePolicy, resolveChat } from "@orb/inference";
import { PresetNotFoundError } from "../contract/errors.ts";
import type { ResolveEffectiveParams } from "../contract/params.ts";
import type { PresetContext, PresetService } from "../contract/service.ts";
import { readablePreset } from "../persistence/queries.ts";

/** The QUALITY dial's DECLARED mapping (redesign §4 cluster 1) — read straight off the dial's own tables,
 *  never off the funnel's output: "what does deep do" stays true even when every knob it feeds is
 *  explicitly overridden below. A knob THIS MODEL cannot take is left out (the same F-14 honesty as the
 *  effort reading above — the mapping may not name a knob the deck refuses to render). `null` with no dial
 *  set, and with an EMPTY entry list, because "deep →" with nothing after it is not a datum. */
function qualityMappingOf(quality: UserIntent["quality"], capability: GenerationCapability): QualityMapping | null {
  if (quality === undefined) {
    return null;
  }
  const entries: QualityMappingEntry[] = [];
  if (capability.reasoning.mode !== "none") {
    entries.push({ knob: "effort", value: QUALITY_EFFORT[quality] });
  }
  const temperature = QUALITY_SAMPLING[quality].temperature;
  if (temperature !== undefined && capability.sampling.temperature !== undefined) {
    entries.push({ knob: "temperature", value: temperature });
  }
  return entries.length === 0 ? null : { quality, entries };
}

export function createResolveEffective(ctx: PresetContext): Pick<PresetService, "resolveEffective"> {
  async function resolveEffective(params: ResolveEffectiveParams): Promise<EffectivePreset> {
    const row = await readablePreset(ctx.db, params.principal.userId, params.id);
    if (row === undefined) {
      throw new PresetNotFoundError(params.id);
    }
    const resolved = await ctx.resolveChatCapability({
      principal: params.principal,
      signal: params.signal,
      ...(params.target !== undefined ? { target: params.target } : {}),
    });
    const { model } = resolved;
    const storedParams = parsePromptConfig(row.config).params;
    // The turn runs the window its preset asks for, so the readout resolves against that one.
    const read = windowForPreset(requireGenerationRead(resolved), storedParams.maxContextTokens);
    const capability = read.generation;
    // The readout previews the turn, so it reads the same stated params the turn runs with (D68).
    const intent = statedIntent(storedParams, capability);
    // The route and the role's posture both change how a budget and the output cap combine, so the readout
    // resolves with the same two the turn hands `resolveChat`. A connection target resolves as a chat turn.
    const posture = postureOfTask(params.target?.kind === "role" ? params.target.task : "chat");
    const turn = resolveChat(intent, read, { route: resolved, posture });
    const carriage = await ctx.resolvePresetCarriage({
      principal: params.principal,
      signal: params.signal,
      params: storedParams,
      ...(params.target !== undefined ? { target: params.target } : {}),
    });
    const cache = resolveCachePolicy({
      context: resolved.cacheContext,
      generation: read,
      preset: intent.responseCache,
      requestedRoleHandling: intent.advanced?.roleHandling,
    });
    return {
      model,
      knobs: effectiveKnobReadings(intent, capability, turn),
      qualityMapping: qualityMappingOf(intent.quality, capability),
      cache: cache.plan,
      cacheWarnings: cache.warnings,
      carriage,
      outputCoversThinking: maxOutputCoversThinking(capability, resolved.features),
    };
  }
  return { resolveEffective };
}
