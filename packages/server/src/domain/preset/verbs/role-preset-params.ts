// Which preset a role reads (D304, 4483), for the user who funds it. A non-chat role gets generation params, projected
// through `ROLE_PRESET_FIELDS`, and the preset's inline reasoning tag pair: never other prompt structure (templates,
// macros, message handling, regex, guided actions) and never chat-only intent. The Chat role gets its preset's whole
// intent, as a chat turn sends it.

import type { PromptConfig, RolePresetParams } from "@orb/contracts/preset";
import { DEFAULT_PROMPT_CONFIG, rolePresetParamsOf } from "@orb/contracts/preset";
import type { RolePresetChoice } from "@orb/contracts/settings";
import { ROLE_PRESET_CHOICE_KINDS } from "@orb/contracts/settings";
import type { PresetId, UserId } from "@orb/kit/ids";
import type { ResolveChatRolePresetParams, ResolveUtilityPresetParams } from "#src/ports/preset.needs.ts";
import type { ResolveBuddyPresetParams } from "#src/ports/preset.ts";
import type { RolePresetParamsDeps, RolePresetParamsResolvers } from "../contract/role-preset-params.ts";
import { createLoadOptionalPreset } from "../substrate/optional-read.ts";

/** A preset's role params, with its `reasoningParse` pair where auto-parse is on: an off pair is inert in chat, so a
 *  background task keeps the house pair. */
function rolePresetOf(config: PromptConfig): RolePresetParams {
  const pair = config.reasoningParse?.autoParse === true ? config.reasoningParse : undefined;
  return rolePresetParamsOf({ ...config.params, ...(pair !== undefined ? { reasoningTags: { prefix: pair.prefix, suffix: pair.suffix } } : {}) });
}

export function buildRolePresetParams(deps: RolePresetParamsDeps): RolePresetParamsResolvers {
  // `null` from a stale/unowned/missing id. A database/I/O/program failure must surface, not silently replace the
  // caller's configured sampling.
  const loadOptional = createLoadOptionalPreset((args) => deps.preset.get(args));
  const presetParams = async (userId: UserId, presetId: PresetId): Promise<RolePresetParams | null> => {
    const detail = await loadOptional(userId, presetId);
    return detail === null ? null : rolePresetOf(detail.config);
  };

  const fromChoice = async (userId: UserId, choice: RolePresetChoice, activePresetId: PresetId | null): Promise<RolePresetParams | undefined> => {
    if (choice.kind === ROLE_PRESET_CHOICE_KINDS.preset) {
      return (await presetParams(userId, choice.presetId)) ?? undefined;
    }
    // Same as chat: the active preset, which falls back to the built-in exactly as a chat turn does.
    const active = activePresetId === null ? null : await presetParams(userId, activePresetId);
    return active ?? rolePresetOf(DEFAULT_PROMPT_CONFIG);
  };

  const resolveUtilityPresetParams: ResolveUtilityPresetParams = async (userId) => {
    const { seeds } = await deps.loadUserSettings(userId);
    return seeds.summarizePreset === null ? undefined : fromChoice(userId, seeds.summarizePreset, seeds.defaultPresetId);
  };

  const resolveBuddyPresetParams: ResolveBuddyPresetParams = async (userId) => {
    const { buddy, seeds } = await deps.loadUserSettings(userId);
    return buddy.preset === null ? undefined : fromChoice(userId, buddy.preset, seeds.defaultPresetId);
  };

  const resolveChatRolePresetParams: ResolveChatRolePresetParams = async (userId) => {
    const { seeds } = await deps.loadUserSettings(userId);
    const active = seeds.defaultPresetId === null ? null : await loadOptional(userId, seeds.defaultPresetId);
    return (active?.config ?? DEFAULT_PROMPT_CONFIG).params;
  };

  return { resolveUtilityPresetParams, resolveBuddyPresetParams, resolveChatRolePresetParams };
}
