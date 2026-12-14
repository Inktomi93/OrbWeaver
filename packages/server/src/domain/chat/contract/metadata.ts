// domain/chat/contract/metadata — the chats.metadata blob parser. This is the one file in the chat
// contract slice with runtime behavior.
//
// Fault isolation: the top level is loose (unknown future fields are preserved); each sub-blob (group /
// roomOverrides / providerRouting) is lazy-parsed independently, so a malformed one falls back to
// its default without nuking its siblings.

import type { ChatMetadata, HostTierRegexAllow, RegexTierAllow } from "@orb/contracts/chat";
import { regexTierKeySchema, roomOverridesSchema, storedGroupConfigSchema } from "@orb/contracts/chat";
import { chatDocumentVisibilitySchema } from "@orb/contracts/databank";
import { chatRpgPointerSchema } from "@orb/contracts/rpg";
import { themeBackgroundSchema } from "@orb/contracts/theme";
import { isPlainObject } from "@orb/kit/guards";
import { stripUndefined } from "@orb/kit/objects";
import { z } from "zod";

export const TOOL_RECURSE_LIMIT_DEFAULT = 5;
export const TOOL_RECURSE_LIMIT_MIN = 1;
export const TOOL_RECURSE_LIMIT_MAX = 20;
export const toolRecurseLimitSchema = z.int().min(TOOL_RECURSE_LIMIT_MIN).max(TOOL_RECURSE_LIMIT_MAX);

/** The stored blob. `z.partialRecord` over the validated key: an unaddressable key fails the sub-blob, which the
 *  chat-metadata parser heals to absent (every tier runs) rather than nuking its siblings. */
export const regexTierAllowSchema: z.ZodType<RegexTierAllow> = z.partialRecord(regexTierKeySchema, z.boolean());

export const hostTierRegexAllowSchema = z
  .strictObject({ enabled: z.boolean().optional(), tiers: regexTierAllowSchema.optional() })
  .transform((view) => ({ enabled: view.enabled, tiers: view.tiers })) satisfies z.ZodType<HostTierRegexAllow>;

/** The declarative shape of the `chats.metadata` blob — every sub-blob independently fault-isolated
 *  (`.catch(undefined)`: a malformed one heals to absent without nuking its siblings) and the object
 *  itself a `z.looseObject` (unknown future fields pass through unstripped). The runtime entry point is
 *  {@link parseChatMetadata}. */
const chatMetadataSchema = z.looseObject({
  // The STORED read (`storedGroupConfigSchema`): retired keys are stripped before the strict arms see
  // them, because the `.catch(undefined)` here is NOT free for a group blob — healing it to absent would
  // silently revert a narrator room to the per-speaker default. Write doors keep the raw strict schema.
  group: storedGroupConfigSchema.optional().catch(undefined),
  roomOverrides: roomOverridesSchema.optional().catch(undefined),
  toolRecurseLimit: toolRecurseLimitSchema.optional().catch(undefined),
  databankVisibility: chatDocumentVisibilitySchema.optional().catch(undefined),
  background: themeBackgroundSchema.optional().catch(undefined),
  rpg: chatRpgPointerSchema.optional().catch(undefined),
  // Fails closed: absent means shared, so a stored value that does not parse reads as the host's off, never as
  // absent.
  hostDisplayScripts: z.boolean().optional().catch(false),
  // B1 — the per-room offer-choices posture. `.optional()` is LOAD-BEARING here in a way it is not for its
  // boolean neighbour above: absent means INHERIT the host's per-user default, not "off", so the heal arm
  // (a corrupt value ⇒ absent) lands on inherit rather than on a silently-forced posture.
  offerChoices: z.boolean().optional().catch(undefined),
  // B7 — the two reaction toggles, the same load-bearing `.optional()`: absent = INHERIT the host's
  // per-user default (`resolveCharactersCanReact` / `resolveReactionsEnabled`), so a corrupt value heals
  // to inherit, never to a forced posture.
  charactersCanReact: z.boolean().optional().catch(undefined),
  reactionsEnabled: z.boolean().optional().catch(undefined),
  // The room's regex levers. Both heal to ABSENT, which is ALLOWED: a corrupt blob must never be
  // able to switch a host's regex off behind their back (the failure direction that matters here is the
  // opposite of the group blob's, where healing to absent would silently revert a posture).
  regexEnabled: z.boolean().optional().catch(undefined),
  // Heals to ABSENT (= on), the regexEnabled direction: a corrupt blob only ever restores the default.
  memberPersonaLore: z.boolean().optional().catch(undefined),
  // Fails closed, the hostDisplayScripts direction: absent means on, so a stored value that does not parse reads as
  // the host's off and never lends a member the host's characters.
  memberCharacterPictures: z.boolean().optional().catch(false),
  // Heals to ABSENT (= off): a corrupt blob never hands the model the host's image connection.
  modelPictures: z.boolean().optional().catch(undefined),
  regexTiers: regexTierAllowSchema.optional().catch(undefined),
}) satisfies z.ZodType<{ [K in keyof ChatMetadata]?: ChatMetadata[K] | undefined }>;

function asRecord(raw: unknown): Record<string, unknown> {
  return isPlainObject(raw) ? raw : {};
}

/** Fault-isolated read of the `chats.metadata` column. Never throws on a corrupt blob — the hot send path
 *  heals to defaults (every sub-blob `.catch`es independently, so this can never reject). `stripUndefined`
 *  restores "absent ⇒ key missing" (zod's `.catch(undefined)` sets the key WITH value `undefined` instead
 *  of omitting it — {@link ChatMetadata}'s optional fields mean absent, not explicit `undefined`). The cast
 *  is sound but not TS-provable: `stripUndefined`'s `Partial<T>` return keeps each property's `| undefined`
 *  arm in its TYPE even though the runtime value can no longer hold it. */
export function parseChatMetadata(raw: unknown): ChatMetadata {
  return stripUndefined(chatMetadataSchema.parse(asRecord(raw))) as ChatMetadata;
}

/** Does the host let members picture the room's seated characters? The room detail and the imagery seat check both
 *  read it here, so the absent ⇒ on default has one spelling. */
export function membersPictureCharacters(metadata: Pick<ChatMetadata, "memberCharacterPictures">): boolean {
  return metadata.memberCharacterPictures !== false;
}

/** Does this room's model get the image tool? The room detail and the turn's teaching knobs both read it here, so
 *  the absent ⇒ off default has one spelling. */
export function modelMakesPictures(metadata: Pick<ChatMetadata, "modelPictures">): boolean {
  return metadata.modelPictures === true;
}

/** The effective recurse-depth cap for a chat's parsed `toolRecurseLimit`: the engine's two prep sites
 *  (`engine/engine.ts`) share this one `?? ` default instead of two inline copies of the same fallback. */
export function resolveToolRecurseLimit(limit: number | undefined): number {
  return limit ?? TOOL_RECURSE_LIMIT_DEFAULT;
}
