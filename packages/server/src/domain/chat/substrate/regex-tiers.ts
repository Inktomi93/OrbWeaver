import type { EffectiveRegexView, RegexTierAllow, RegexTierGroupView, RegexTierKey, RegexTierRowView } from "@orb/contracts/chat";
import { CHARACTER_TIER_PREFIX, regexTierKeySchema } from "@orb/contracts/chat";
import { regexScriptViewSchema } from "@orb/contracts/regex";
import type { CharacterId } from "@orb/kit/ids";
import { z } from "zod";

/** Mint one seated character's tier key. The ONE place the prefix is written. */
export function characterRegexTierKey(characterId: CharacterId): RegexTierKey {
  return `${CHARACTER_TIER_PREFIX}${characterId}`;
}

/** THE PRECEDENCE, one home: a tier runs unless the room explicitly switched it off. Read by the server
 *  resolver, by the lever strip's switch state, and by the in-force count in the section's kicker — three
 *  readers that must never spell `?? true` differently. */
export function isRegexTierAllowed(allow: RegexTierAllow | undefined, key: RegexTierKey): boolean {
  return allow?.[key] !== false;
}

/** THE MASTER's precedence — same absent-⇒-on rule for `ChatMetadata.regexEnabled`. Its own function because
 *  the master is a different key with the same default, and a shared `?? true` would read as an accident. */
export function isRegexEnabledInChat(regexEnabled: boolean | undefined): boolean {
  return regexEnabled !== false;
}
const regexTierRowViewSchema = z.strictObject({
  script: regexScriptViewSchema,
  runsAt: z.number().nullable(),
  attachedElsewhere: z.boolean(),
}) satisfies z.ZodType<RegexTierRowView>;
const regexTierGroupViewSchema = z.strictObject({
  scope: regexTierKeySchema,
  allowed: z.boolean(),
  label: z.string().optional(),
  rows: z.array(regexTierRowViewSchema).readonly(),
}) satisfies z.ZodType<RegexTierGroupView>;

export const effectiveRegexViewSchema = z.strictObject({
  enabled: z.boolean(),
  tiers: z.array(regexTierGroupViewSchema).readonly(),
  effectiveCount: z.number().int().nonnegative(),
}) satisfies z.ZodType<EffectiveRegexView>;
