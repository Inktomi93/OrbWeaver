// Resolve the caller's prompt material and live funding on every greeting, after the verb's ownership gate.

import { ownFunderOf } from "@orb/contracts/identity";
import { DEFAULT_GUIDED_ACTIONS, SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import { resolveSideGenSampling, soleReplyOf } from "@orb/inference";
import type { GreetingCompletionDeps, GreetingTemplateDeps } from "../contract/greeting-ops.ts";
import type { CharacterContext } from "../contract/service.ts";

export function createGreetingTemplate(deps: GreetingTemplateDeps): CharacterContext["resolveGreetingTemplate"] {
  return async ({ caller, kind }) => {
    const defaultPresetId = await deps.readDefaultPresetId(caller);
    const fallback = DEFAULT_GUIDED_ACTIONS[kind].prompt;
    if (defaultPresetId === null) {
      return { template: fallback, prose: {} };
    }
    const config = await deps.readPresetConfig(caller.userId, defaultPresetId);
    if (config === null) {
      return { template: fallback, prose: {} };
    }
    return { template: config.guidedActions?.[kind].prompt ?? fallback, prose: config.prose };
  };
}

export function createGreetingCompletion(deps: GreetingCompletionDeps): CharacterContext["generateGreetingText"] {
  return async ({ caller, prompt, signal }) => {
    const presetParams = await deps.resolveUtilityPresetParams(caller.userId);
    const posture = resolveSideGenSampling(SIDE_GEN_POSTURES.greeting_studio, presetParams);
    const rc = await deps.roleClientsFor(ownFunderOf(caller));
    const res = await rc.summarize([{ systemPrompt: prompt, userPrompt: "" }], { ...posture, signal });
    // An empty reply is a blank greeting that still costs what its usage reports.
    const reply = soleReplyOf(res);
    const { text, usage } = reply.kind === "answered" ? reply.item : { text: "", usage: reply.usage };
    return { text: text.trim(), costUsd: usage?.costUsd ?? null };
  };
}
