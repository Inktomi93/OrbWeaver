// D298: the caller clears room visibility before the host's authority or storage is reached.
// `resolveRoomRunAs` is the one seat check for a person's room picture and prompt preview. A member gets the host's
// principal, and with it the host's character cards, avatars and generations, only for no subject or for a subject
// the room seats while the host's member-pictures switch is on. Every refusal lands before a card, avatar or spend.
import { DomainNotFoundError } from "@orb/kit/errors";
import { CHAT_OP_CODES, ChatOperationError } from "../contract/errors.ts";
import type { ImageryRoomAccess, ImageryRoomAccessDeps } from "../contract/imagery-access.ts";
import { resolveTurnIdentityVia } from "../substrate/turn-access.ts";

export function createImageryRoomAccess(deps: ImageryRoomAccessDeps): ImageryRoomAccess {
  return {
    callerInChat: async (caller, chatId) => (await deps.resolveViewerVisibility(chatId, caller.userId)) !== null,
    resolveRoomRunAs: async (caller, chatId, subjectCharacterId): ReturnType<ImageryRoomAccess["resolveRoomRunAs"]> => {
      if ((await deps.resolveViewerVisibility(chatId, caller.userId)) === null) {
        throw new DomainNotFoundError({ kind: "chat", id: chatId });
      }
      // A hostless room and a room whose host is disabled refuse alike, as a turn does: neither has a host whose
      // connections a member may spend.
      const hostUserId = await deps.resolveConsentingHostUserId(chatId);
      if (hostUserId === null) {
        throw new DomainNotFoundError({ kind: "chat", id: chatId });
      }
      const { runAsUserId } = resolveTurnIdentityVia({ principalUserId: caller.userId, hostUserId });
      // The host reads its own library: a character it owns resolves, any other id misses at the owner-checked read.
      if (runAsUserId === caller.userId) {
        return caller;
      }
      if (subjectCharacterId !== undefined) {
        // A character the room does not seat is not the room's to lend, whoever owns it: not found, as for a stranger.
        if (!(await deps.isCharacterSeated(chatId, subjectCharacterId))) {
          throw new DomainNotFoundError({ kind: "character", id: subjectCharacterId });
        }
        if (!(await deps.membersPictureCharacters(chatId))) {
          throw new ChatOperationError(
            CHAT_OP_CODES.memberCharacterPicturesOff,
            `chat ${chatId}: the host does not let members make pictures of its characters`,
          );
        }
      }
      return await deps.resolveHostPrincipal(runAsUserId);
    },
  };
}
