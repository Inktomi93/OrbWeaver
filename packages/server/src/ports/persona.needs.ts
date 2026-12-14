import type { Principal } from "@orb/contracts/identity";
import type { ChatId, PersonaId, UserId } from "@orb/kit/ids";

/** Capture the rooms a persona reaches before junction teardown; call the thunk only after the owner-scoped write succeeds. */
export type CapturePersonaRoomReachOp = (personaId: PersonaId) => Promise<() => void>;

/** The room-membership gate persona's set-active verb asks before it writes: resolves for a present member of the room,
 *  throws for anyone else. Persona declares it; the room owner fills it. */
export type RequirePersonaRoomMemberOp = (principal: Principal, chatId: ChatId) => Promise<void>;

/** The seat write that makes a persona the member's active one in a room; a null persona clears it. Persona declares
 *  it; the room owner fills it. */
export type SetRoomActivePersonaOp = (chatId: ChatId, userId: UserId, personaId: PersonaId | null) => Promise<void>;
