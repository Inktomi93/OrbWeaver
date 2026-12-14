import type { Principal } from "@orb/contracts/identity";
import type { RegexScriptRow } from "@orb/contracts/regex";
import type { ChatId, RegexScriptId, UserId } from "@orb/kit/ids";

/** The room-host gate, the host twin of {@link RequireParticipantOp}: resolves for the room's host, throws for anyone else. */
export type RequireHostOp = (principal: Principal, chatId: ChatId) => Promise<void>;

/** The room's present host, or `null` for a hostless room. A consumer domain that filters a room's attachments by
 *  owner reads the host through this op, because it reads neither the roster nor `chats`. */
export type ResolveChatHostOp = (chatId: ChatId) => Promise<UserId | null>;

/** Narrow the present host's room-tier rows to what a non-host member of `chatId` may read: the room-tier part of
 *  that member's display read. Nothing while the host withholds their display scripts; otherwise only the enabled
 *  display-pass rows the room's levers apply. The caller has already gated membership and resolved the host. */
export type RoomTierForMemberOp = (chatId: ChatId, hostRows: readonly RegexScriptRow[]) => Promise<RegexScriptRow[]>;

/** Capture the rooms the scripts reach before junction teardown; call the thunk with the ids that were deleted. */
export type CaptureRegexRoomReachOp = (scriptIds: readonly RegexScriptId[]) => Promise<(deleted: readonly RegexScriptId[]) => void>;
