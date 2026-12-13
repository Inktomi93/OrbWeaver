// @orb/contracts/rpg/inputs — the TRANSPORT WIRE input schemas for the `rpg.*` verb procs. The rpg
// router is a thin pass-through (`ctx.services.rpg.<verb>({ principal: ctx.auth, ...input })`), so each proc
// needs a wire schema for the caller-supplied fields (chatId + the authored payload) MINUS the `principal`
// (the transport seam mints that from the resolved identity — never client input). These are the cross-
// boundary trust-boundary shapes, so they home HERE (not the domain-internal `contract/params.ts`, which
// carries `Principal` and is server-only) — the `chatInjectionInputSchema` precedent `chat.ts` extends.
//
// DERIVE, NEVER RE-SPELL: every union/owned shape a sibling module already owns is REUSED —
// `rpgActorRefSchema` (the discriminated actor union), `rpgTrackerDefSchema` (the whole tracker set write),
// `rpgStatProfileSchema`, and the enum schemas. Only the plain payload envelopes (chatId + scalar fields the
// contract has no schema for, e.g. a checkpoint `label`, a dice `notation`) are spelled here. TypeIDs use
// their prefix-validating schema; the prefixless in-snapshot quest id uses `brandedId("RpgQuestId")`. The
// OWNER/MEMBER gate inside each verb remains the authority boundary: a wire-valid-but-foreign id collapses
// to a leak-free NOT_FOUND, never a router-tier gate.

import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { rpgJournalTypeSchema } from "./enums.ts";

/** The shared chatId trust-boundary field — game-ness + authority BOTH resolve through it (no `ownerId`, D23). */
export const chatIdField = typeIdSchema(ID_PREFIX.chat);

/** `addJournalEntry` — a hand journal entry (host); `type` rides the DERIVED journal-type enum. */
export const rpgAddJournalEntryInputSchema = z.strictObject({
  chatId: chatIdField,
  type: rpgJournalTypeSchema,
  // The free gloss carried when `type === "custom"` (the relationship-kind shape). Omit ⇒ "".
  label: z.string().optional(),
  title: z.string().min(1),
  content: z.string(),
});

export type RpgAddJournalEntryInput = z.output<typeof rpgAddJournalEntryInputSchema>;
