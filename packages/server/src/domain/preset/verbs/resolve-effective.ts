// verb: resolveEffective — the generation funnel PROJECTED for the editor (redesign §4.3 / D5, F9). The deck
// must show what the NEXT TURN WILL ACTUALLY SEND, and the funnel resolves server-side; before this verb the
// editor had no honest source for it .
//
// ONE HOME, TWO CONSUMERS: the value of every knob below comes from `resolveChat(params, capability, { wire,
// posture })` — literally the call every chat runner makes once per turn (`funnel/resolve-chat`) — and the
// LABEL that says which rung produced it is `effectiveKnobReadings`, which lives beside the funnel because a
// build step's trace record asks the same question of the same call. This verb resolves NO policy of its
// own: the rung is read for the LABEL only, never to compute a value.
//
// WHICH ROUTE IT PREVIEWS and WHAT EACH CONTROL CAN DO are the connection's answer (`resolvePresetPreview`): the route
// the selector would send the preset's next turn on, for the params that turn carries over every offered route, and the
// same planners a turn runs, asked on every route, so the deck shows a control exactly where some route carries it.
//
// Read-only: no write, no audit, no event.

import { maxOutputCoversThinking, requireGenerationRead, windowForPreset } from "@orb/contracts/inference";
import type { EffectivePreset } from "@orb/contracts/preset";
import { parsePromptConfig } from "@orb/contracts/preset";
import { effectiveKnobReadings, postureOfTask, resolveCachePolicy, resolveChat } from "@orb/inference";
import { PresetNotFoundError } from "../contract/errors.ts";
import type { ResolveEffectiveParams } from "../contract/params.ts";
import type { PresetContext, PresetService } from "../contract/service.ts";
import { readablePreset } from "../persistence/queries.ts";

export function createResolveEffective(ctx: PresetContext): Pick<PresetService, "resolveEffective"> {
  async function resolveEffective(params: ResolveEffectiveParams): Promise<EffectivePreset> {
    const row = await readablePreset(ctx.db, params.principal.userId, params.id);
    if (row === undefined) {
      throw new PresetNotFoundError(params.id);
    }
    const storedParams = parsePromptConfig(row.config).params;
    // The readout previews the turn: the route it would be sent on, with the params it carries there (D68).
    const {
      route: resolved,
      intent,
      carriage,
    } = await ctx.resolvePresetPreview({
      principal: params.principal,
      signal: params.signal,
      params: storedParams,
      ...(params.target !== undefined ? { target: params.target } : {}),
    });
    const { model } = resolved;
    // The turn runs the window its preset asks for, so the readout resolves against that one.
    const read = windowForPreset(requireGenerationRead(resolved), storedParams.maxContextTokens);
    const capability = read.generation;
    // The route and the role's posture both change how a budget and the output cap combine, so the readout
    // resolves with the same two the turn hands `resolveChat`. A connection target resolves as a chat turn.
    const posture = postureOfTask(params.target?.kind === "role" ? params.target.task : "chat");
    const turn = resolveChat(intent, read, { route: resolved, posture });
    const cache = resolveCachePolicy({
      context: resolved.cacheContext,
      generation: read,
      preset: intent.responseCache,
    });
    return {
      model,
      knobs: effectiveKnobReadings(intent, capability, turn),
      cache: cache.plan,
      cacheWarnings: cache.warnings,
      carriage,
      route: resolved.route,
      outputCoversThinking: maxOutputCoversThinking(capability, resolved.features),
    };
  }
  return { resolveEffective };
}
