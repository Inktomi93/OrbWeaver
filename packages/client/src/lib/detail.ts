import type { ChatDetail, ParticipantView } from "@orb/contracts/chat";

/** The roster seat of {@link ChatDetail.viewerGalleryCharacterId}: the character whose gallery the viewer's
 *  pictures here join, or `null` when the viewer owns none. The one read every gallery door uses. */
export function viewerGalleryCharacter(detail: Pick<ChatDetail, "viewerGalleryCharacterId" | "participants">): ParticipantView | null {
  const characterId = detail.viewerGalleryCharacterId;
  return characterId === null ? null : (detail.participants.find((participant) => participant.characterId === characterId) ?? null);
}
