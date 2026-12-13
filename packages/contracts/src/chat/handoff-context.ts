import type { CharacterId, ChatId, ConsentingHostId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/** Source and recipient identities in an already-authorized host-handoff plan. */
export interface HandoffCardPair {
  readonly sourceCharacterId: CharacterId;
  readonly characterId: CharacterId;
}

export interface HandoffCardCopy extends HandoffCardPair {}

// Internal, FK-derived ids rather than wire input: the source and destination were minted or read through character's
// typed doors before a handoff marker exists, so the stored text is a character TypeID and parses as one.
const storedCharacterId = typeIdSchema(ID_PREFIX.character);

/** The actor re-keys `chat_handoff_resumptions.actor_rekeys` stores; chat's read seam parses a stored row with it. */
export const handoffCardPairsSchema = z.array(
  // Stored data: a key outside the pair is dropped on read.
  z.object({ sourceCharacterId: storedCharacterId, characterId: storedCharacterId }).strip(),
) satisfies z.ZodType<readonly HandoffCardPair[]>;

/** Cross-domain handoff data; the chat verb resolves authority before invoking its owning-domain operations. */
export interface HandoffHealArgs {
  readonly chatId: ChatId;
  readonly newHostUserId: UserId;
  readonly oldHostUserId: ConsentingHostId;
  readonly copyGmPreset: boolean;
  readonly cardCopies: readonly HandoffCardPair[];
}
