// The room a notice is about, when the reader can still open it. Every notice names its room on the wire; only some leave a room to go
// to: a removal and a room that is gone do not, an invitation and a nomination open theirs through their own answer.

import type { NotificationEvent, NotificationType } from "@orb/contracts/notifications";
import type { ChatId } from "@orb/kit/ids";

const NOTICE_ROOM: { readonly [K in NotificationType]: (payload: Extract<NotificationEvent, { type: K }>) => ChatId | null } = {
  invite: () => null,
  kicked: () => null,
  "handoff-nominated": () => null,
  "handoff-accepted": (payload) => payload.chatId,
  "deferred-turn-dropped": (payload) => (payload.reason === "consent" ? payload.chatId : null),
  "automation-notice": (payload) => payload.chatId,
  "plugin-disabled": () => null,
  "plugins-awaiting-consent": () => null,
  "buddy-proposal-waiting": () => null,
  "buddy-build-landed": () => null,
  "buddy-build-failed": () => null,
  "buddy-step-limit": () => null,
  "buddy-cap-reached": () => null,
  "buddy-needs-input": () => null,
  "buddy-model-unreachable": () => null,
  "buddy-build-truncated": () => null,
};

export function noticeRoomOf(payload: NotificationEvent): ChatId | null {
  const room = NOTICE_ROOM[payload.type] as (payload: NotificationEvent) => ChatId | null;
  return room(payload);
}
