import type { SpeakerRef } from "@orb/contracts/chat";
import { MESSAGE_KIND_POLICY, MESSAGE_KINDS } from "@orb/contracts/chat";
import type { MessageKind, ParticipantKind } from "@orb/kit/message-author";

// `kind` carries TWO facts: the identity table (userId vs characterId) AND who DRIVES the seat.
// `AI_DRIVEN_KINDS` splits out the DRIVE axis (the seats arbitration schedules/voices); `USER_BACKED_KINDS`
// is the column shape that FKs `users`. A kind added to the tuple must be placed on both axes here.
const AI_DRIVEN_KINDS = ["character"] as const satisfies readonly ParticipantKind[];
const USER_BACKED_KINDS = ["human"] as const satisfies readonly ParticipantKind[];
export const isAiDriven = (k: ParticipantKind): boolean => (AI_DRIVEN_KINDS as readonly ParticipantKind[]).includes(k);
export const isUserBacked = (k: ParticipantKind): boolean => (USER_BACKED_KINDS as readonly ParticipantKind[]).includes(k);

/** The stable string key for a {@link SpeakerRef}. */
export function speakerKey(ref: SpeakerRef): string {
  return `c:${ref.characterId}`;
}

/** The kinds a memory build ingests — DERIVED from {@link MESSAGE_KIND_POLICY}, never re-spelled, so the
 *  policy row is the only place the answer lives (the memory canon load reads this). */
export const MEMORY_INGEST_KINDS: readonly MessageKind[] = MESSAGE_KINDS.filter((k) => MESSAGE_KIND_POLICY[k].memory === "ingest");
