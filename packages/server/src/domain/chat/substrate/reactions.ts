import type { ChatReactionsView, MessageReactionGroup } from "@orb/contracts/chat";
import { reactionEmojiSchema } from "@orb/contracts/chat";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/** How deep a scrollback the pill row can answer for, in reacted MESSAGE SLOTS. The room-scoped read is one
 *  bounded window the client indexes by `variantId` (the `rpg.listTurnToolCalls` shape, and windowed by SLOT
 *  for the same reason: rows are per-VARIANT, so a reroll-heavy slot would otherwise spend the budget on
 *  swipes nobody can look at while an older SELECTED variant still on screen went dark). Homed here so the
 *  wire ceiling, the domain's clamp and the client's ask are one number. */
export const CHAT_REACTION_SLOT_WINDOW = 200;

/** The stored segment snippet's cap (chars, over the span's TRIMMED text — kit `segmentSnippet`). Long
 *  enough to fingerprint a line against a same-speaker insert; short enough that a row is never a second
 *  copy of the message. */
export const REACTION_SEGMENT_SNIPPET_MAX = 120;

/** The prompt-attribution loop's bounds (owner-tunable in shape; the tunable SURFACE is a recorded flip —
 *  these constants are the one built home).
 *  `MAX_PER_MESSAGE` = most-recent K reactions attributed per message (a brigaded message cannot blow the
 *  prompt budget); `CONTENT_CAP` = bodies past it skip re-segmentation (whole-message note only);
 *  `SLOT_WINDOW` = how many newest reacted slots the loop reads at all (recency is the loop's whole value —
 *  the model acknowledges what just happened). */
export const REACTION_ATTRIBUTION_MAX_PER_MESSAGE = 8;
export const REACTION_ATTRIBUTION_CONTENT_CAP = 32_000;
export const REACTION_ATTRIBUTION_SLOT_WINDOW = 10;

const messageReactionGroupSchema = z.strictObject({
  variantId: typeIdSchema(ID_PREFIX.messageVariant),
  segmentIndex: z.number().nullable(),
  segmentSpeaker: z.string().nullable(),
  segmentSnippet: z.string().nullable(),
  emoji: reactionEmojiSchema,
  reactorParticipantIds: z.array(typeIdSchema(ID_PREFIX.chatParticipant)).readonly(),
}) satisfies z.ZodType<MessageReactionGroup>;

export const chatReactionsViewSchema = z.strictObject({
  reactionsEnabled: z.boolean(),
  groups: z.array(messageReactionGroupSchema).readonly(),
}) satisfies z.ZodType<ChatReactionsView>;
