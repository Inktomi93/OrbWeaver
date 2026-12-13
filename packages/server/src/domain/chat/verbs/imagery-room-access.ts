// D298: the caller clears room visibility before the host's authority or storage is reached.
// `resolveRoomRunAs` is the one seat check for a person's room picture and prompt preview. A member gets the host's
// principal, and with it the host's character cards, avatars and generations, only for a named subject the room seats,
// checked first so a forged id reads as not-found whatever the switch says. A named subject or any portrait also needs
// the host's member-pictures switch on, because a portrait that names no one still portrays the room's first
// character. Scene, background and free pictures run as the host whatever the switch says, but with it off they join
// no host character's gallery. Every refusal lands before a card, an avatar or a spend. A member reuses only pictures
// made from the instant their history floor opens.
import { NO_HISTORY_FLOOR } from "@orb/contracts/chat";
import { isPortraitMode } from "@orb/contracts/imagery";
import { DomainNotFoundError } from "@orb/kit/errors";
import type { chatTurnEngineOps } from "../context.ts";
import { CHAT_OP_CODES, ChatOperationError } from "../contract/errors.ts";
import type { ImageryRoomAccess, ImageryRoomAccessDeps } from "../contract/imagery-access.ts";

type ResolveRoomRunAs = ImageryRoomAccess["resolveRoomRunAs"];

export function createImageryRoomAccess(deps: ImageryRoomAccessDeps, turnEngine: Pick<typeof chatTurnEngineOps, "resolveTurnIdentity">): ImageryRoomAccess {
  // The member's refusals, in order: an unseated subject, then the host's switch. Returns the switch, which also
  // decides whether the member's picture may join a host character's gallery.
  const admitMemberAsk = async (chatId: Parameters<ResolveRoomRunAs>[1], ask: Parameters<ResolveRoomRunAs>[2]): Promise<boolean> => {
    const { subjectCharacterId, mode } = ask;
    // A character the room does not seat is not the room's to lend, whoever owns it: not found, as for a stranger.
    if (subjectCharacterId !== undefined && !(await deps.isCharacterSeated(chatId, subjectCharacterId))) {
      throw new DomainNotFoundError({ kind: "character", id: subjectCharacterId });
    }
    const switchOn = await deps.membersPictureCharacters(chatId);
    if (!switchOn && (subjectCharacterId !== undefined || isPortraitMode(mode))) {
      throw new ChatOperationError(CHAT_OP_CODES.memberCharacterPicturesOff, `chat ${chatId}: the host does not let members make pictures of its characters`);
    }
    return switchOn;
  };

  return {
    callerInChat: async (caller, chatId) => (await deps.resolveViewerVisibility(chatId, caller.userId)) !== null,
    resolveRoomRunAs: async (caller, chatId, ask): ReturnType<ResolveRoomRunAs> => {
      const visibility = await deps.resolveViewerVisibility(chatId, caller.userId);
      if (visibility === null) {
        throw new DomainNotFoundError({ kind: "chat", id: chatId });
      }
      // A hostless room and a room whose host is disabled refuse alike, as a turn does: neither has a host whose
      // connections a member may spend.
      const hostUserId = await deps.resolveConsentingHostUserId(chatId);
      if (hostUserId === null) {
        throw new DomainNotFoundError({ kind: "chat", id: chatId });
      }
      const { runAsUserId } = turnEngine.resolveTurnIdentity({ principalUserId: caller.userId, hostUserId });
      // The host reads its own library: a character it owns resolves, any other id misses at the owner-checked read.
      if (runAsUserId === caller.userId) {
        return { principal: caller, funder: hostUserId, reuseFloorAt: null, mayJoinGallery: true };
      }
      const mayJoinGallery = await admitMemberAsk(chatId, ask);
      const reuseFloorAt = visibility.historyFloorSeq === NO_HISTORY_FLOOR ? null : await floorOpensAt(chatId, caller.userId);
      return { principal: await deps.resolveHostPrincipal(hostUserId), funder: hostUserId, reuseFloorAt, mayJoinGallery };
    },
  };

  // The floor is seq-keyed and a generation is time-keyed: a floored member's floor opens at their latest join. A seat
  // gone since the visibility read reads as not-found, never as unclamped.
  async function floorOpensAt(chatId: Parameters<ResolveRoomRunAs>[1], userId: Parameters<ResolveRoomRunAs>[0]["userId"]): Promise<number> {
    const joinedAt = await deps.loadPresentJoinedAt(chatId, userId);
    if (joinedAt === null) {
      throw new DomainNotFoundError({ kind: "chat", id: chatId });
    }
    return joinedAt;
  }
}
