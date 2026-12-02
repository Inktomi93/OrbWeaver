// What one notification says. The inbox row prints one sentence, and a toast raised for the same row prints the same
// words, so a reader who meets a notification twice does not have to work out it is the same fact. The one exception is
// the toast for a long free-text notice, which splits into a short title and the text in its description.

import type { NotificationEvent, NotificationType } from "@orb/contracts/notifications";
import { AUTOMATION_NOTICE_TITLE, DEFERRED_TURN_CHAT_GONE_COPY, DEFERRED_TURN_HOST_UNAVAILABLE_COPY, KICKED_ROW_COPY } from "./notifications-copy.ts";

/** The per-reason row copy — a mapped Record so a new NotificationEvent member fails tsc until it says
 *  what the inbox row reads. A handle is lowercase, so no sentence opens on one. */
const ROW_COPY: {
  readonly [K in NotificationType]: (payload: Extract<NotificationEvent, { type: K }>) => string;
} = {
  invite: (p) => `Invited to a chat by ${p.invitedByHandle}`,
  kicked: () => KICKED_ROW_COPY,
  "handoff-nominated": () => "You've been nominated to host a chat",
  "handoff-accepted": (p) => `Your chat is now hosted by ${p.newHostHandle}`,
  "deferred-turn-dropped": (p) => (p.reason === "consent" ? DEFERRED_TURN_HOST_UNAVAILABLE_COPY : DEFERRED_TURN_CHAT_GONE_COPY),
  "automation-notice": (p) => `${AUTOMATION_NOTICE_TITLE}: ${p.message}`,
  // The crash policy turns a plugin off after repeated failures; the payload names it when the producer knew its name.
  "plugin-disabled": (p) => `${p.pluginName ?? "A plugin"} was turned off after it kept failing`,
  // THE FRESH-BOOT ASK. ONE aggregate row, never one per plugin — the count is the whole
  // message, and what each plugin asks for (and why) is read on the consent screen the Review action opens,
  // which is the only place the answer can actually be given. The wording is the Extensions pane's
  // awaiting-consent sentence, deliberately: both surfaces describe the same nine rows, and a reader who
  // meets it twice should not have to work out that it is the same fact.
  "plugins-awaiting-consent": (p) =>
    p.pendingCount === 1
      ? "One plugin is installed but not allowed to do anything yet"
      : `${p.pendingCount} plugins are installed but not allowed to do anything yet`,
  // The buddy rows name where the result is, the session page their action opens, and never ask for a refresh.
  "buddy-proposal-waiting": () => "Your familiar built a plugin change for you to review",
  "buddy-build-landed": () => "Your familiar finished a build",
  "buddy-build-failed": () => "A familiar build failed",
  "buddy-step-limit": () => "A familiar build stopped at its step limit and is waiting for you to continue it",
  "buddy-cap-reached": () => "A familiar build reached its cap and is waiting for you",
  "buddy-needs-input": () => "Your familiar has a question for you",
  "buddy-model-unreachable": () => "A familiar build couldn't reach its model. Check the connection",
  "buddy-build-truncated": () => "A familiar build was cut off and is waiting for you to continue it",
};

export function rowCopy(payload: NotificationEvent): string {
  const handler = ROW_COPY[payload.type] as (p: NotificationEvent) => string;
  return handler(payload);
}

/** The words a toast prints for one notification: the row's sentence as the title, except an automation notice, whose
 *  text is an author's free sentence (up to the contract's cap) and belongs in the description under a short title. */
export function toastCopy(payload: NotificationEvent): { readonly title: string; readonly description?: string } {
  return payload.type === "automation-notice" ? { title: AUTOMATION_NOTICE_TITLE, description: payload.message } : { title: rowCopy(payload) };
}
