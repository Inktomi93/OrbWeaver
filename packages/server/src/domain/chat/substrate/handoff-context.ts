import type { HandoffCardPair } from "@orb/contracts/chat";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

// Internal, FK-derived ids rather than wire input: the source and destination were minted or read through character's
// typed doors before a handoff marker exists, so the stored text is a character TypeID and parses as one.
const storedCharacterId = typeIdSchema(ID_PREFIX.character);

/** The actor re-keys `chat_handoff_resumptions.actor_rekeys` stores; chat's read seam parses a stored row with it. */
export const handoffCardPairsSchema = z.array(
  // Stored data: a key outside the pair is dropped on read.
  z.object({ sourceCharacterId: storedCharacterId, characterId: storedCharacterId }).strip(),
) satisfies z.ZodType<readonly HandoffCardPair[]>;
