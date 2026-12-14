import type { Principal } from "@orb/contracts/identity";
import type { ChatId } from "@orb/kit/ids";

/** The room-membership gate: resolves for a participant, throws for anyone else. Chat owns the guard and every
 *  consumer domain takes it as an injected op. */
export type RequireParticipantOp = (principal: Principal, chatId: ChatId) => Promise<void>;
