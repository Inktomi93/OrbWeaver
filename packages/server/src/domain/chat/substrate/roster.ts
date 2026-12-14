import type { CardScriptConsents, HandoffOffer, HandoffOfferContents, MemberCardView } from "@orb/contracts/chat";
import { allowsInteractiveCards, memberCardVisibilitySchema } from "@orb/contracts/chat";
import { tagViewSchema } from "@orb/contracts/tag";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/** Whether the viewer's consent is even asked: the author's step must allow scripts first. The card-frame route reads
 *  the viewer's settings only when this holds. */
export function cardScriptsNeedViewerConsent(consents: Omit<CardScriptConsents, "viewerRuns">): boolean {
  return allowsInteractiveCards(consents.step);
}

/** The no-offer offer — the shape a `null` column means, spelled once so no consumer re-spells
 *  `{ copyCharacters: false, copyGmPreset: false }` and no arm can drift from the byte-identical default. */
export const NO_HANDOFF_OFFER: HandoffOffer = { copyCharacters: false, copyGmPreset: false };

/** The disclosure of an offer that copies nothing — the value every offer-less nomination sends, spelled
 *  once so no producer re-spells the zeros. */
export const NO_HANDOFF_OFFER_CONTENTS: HandoffOfferContents = { characters: 0, worldBooks: 0, regexScripts: 0, gmPreset: false };

/** Accept a TARGETED invite by its id — the in-app notification→accept path (the token-free twin of
 *  `redeemInviteSchema`). No raw token: the invitee's own authenticated identity is the authorization (the
 *  invite is BOUND to their `invitedUserId`), so the `/join/:token` link never has to leave the app. Keyed by
 *  the `inviteId` the durable `invite` notification carries — the same handle `declineInvite` takes. A
 *  share-link (untargeted) invite is NOT acceptable by id (token-only); a foreign/invalid id is a leak-free
 *  NOT_FOUND downstream. */
export const acceptInviteSchema = z.strictObject({
  inviteId: typeIdSchema(ID_PREFIX.chatInvite),
});

export const memberCardViewSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  visibility: memberCardVisibilitySchema,
  name: z.string(),
  avatarHash: z.string().nullable(),
  description: z.string().nullable(),
  personality: z.string().nullable(),
  scenario: z.string().nullable(),
  greetings: z.array(z.string()).nullable(),
  exampleMessages: z.string().nullable(),
  tags: z.array(z.string()).nullable(),
  editableTags: z
    .array(tagViewSchema.pick({ id: true, name: true }))
    .readonly()
    .nullable(),
  creatorNotes: z.string().nullable(),
  lore: z.array(z.string()).nullable(),
  systemPrompt: z.string().nullable(),
  postHistoryInstructions: z.string().nullable(),
  authorsNoteDepth: z.number().nullable(),
}) satisfies z.ZodType<MemberCardView>;
