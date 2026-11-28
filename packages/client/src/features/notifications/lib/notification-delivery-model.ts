// The "Notifications" settings SECTION MODEL — the section's non-JSX facts: the ONE `ConfigSubcategory` shared by
// the contribution def and the body's `<Section>` anchor stamp (split out so neither imports the other), the words
// each kind and each delivery wear, and the delivery Select's options. Every table is a mapped Record over its
// contract tuple, so a new kind or a new delivery fails tsc until it says what the settings pane reads.

import type { NotificationDelivery, NotificationType } from "@orb/contracts/notifications";
import { NOTIFICATION_DELIVERIES, NOTIFICATION_TYPES } from "@orb/contracts/notifications";
import type { SelectOption } from "@orb/ui/select/items";
import type { ConfigSettingLeaf, ConfigSubcategory } from "#state";

/** The kind's name in the pane, and what raising it means for the reader. */
const KIND_COPY: Readonly<Record<NotificationType, { readonly label: string; readonly summary: string }>> = {
  invite: { label: "Chat invitations", summary: "Someone invited you to a chat." },
  kicked: { label: "Removed from a chat", summary: "A host removed you from a chat." },
  "handoff-nominated": { label: "Host handoff offers", summary: "A host nominated you to take over hosting a chat." },
  "handoff-accepted": { label: "Host handoff accepted", summary: "Someone accepted hosting a chat you hosted." },
  "deferred-turn-dropped": { label: "Replies that could not run", summary: "An AI reply you asked for while the host was away could not run." },
  "automation-notice": { label: "Automation notices", summary: "An automation rule or a plugin posted a notice, or a rule turned itself off." },
  "plugin-disabled": { label: "Plugins turned off", summary: "A plugin was turned off after it kept failing." },
  "plugins-awaiting-consent": { label: "Plugins waiting for permission", summary: "Installed plugins are waiting for you to allow what they ask for." },
};

const DELIVERY_LABELS: Readonly<Record<NotificationDelivery, string>> = {
  toast: "Toast and inbox",
  inbox: "Inbox only",
  mute: "Muted",
};

/** The delivery Select's options, in the contract's order. */
export const DELIVERY_ITEMS: readonly SelectOption<NotificationDelivery>[] = NOTIFICATION_DELIVERIES.map((value) => ({
  value,
  label: DELIVERY_LABELS[value],
}));

export function deliveryKindLabel(type: NotificationType): string {
  return KIND_COPY[type].label;
}

/** The leaf id of one kind's row — also its search id and its `SettingRow` address. */
export function deliveryLeafId(type: NotificationType): string {
  return `delivery-${type}`;
}

const DELIVERY_LEAVES: readonly ConfigSettingLeaf[] = NOTIFICATION_TYPES.map((type) => ({
  id: deliveryLeafId(type),
  label: KIND_COPY[type].label,
  keywords: ["notification", "toast", "inbox", "mute", "silence", "alert"],
  teach: {
    summary: `${KIND_COPY[type].summary} Toast and inbox shows a toast when it arrives and keeps it in your inbox. Inbox only keeps it in your inbox without a toast. Muted hides it: no toast, no unread mark, and it stays out of your inbox until you change this.`,
    affects: ["what you are shown when this kind of notification arrives, on this account everywhere"],
  },
}));

/** The section's id in the config-section registry. */
export const NOTIFICATION_DELIVERY_SECTION_ID = "notification-delivery";

export const NOTIFICATION_DELIVERY_SUBCATEGORY: ConfigSubcategory = {
  id: NOTIFICATION_DELIVERY_SECTION_ID,
  label: "Notifications",
  keywords: ["notification", "notifications", "toast", "inbox", "mute", "bell"],
  teach: {
    summary:
      "How each kind of notification reaches you: a toast and the inbox, the inbox alone, or muted. Kinds you never set follow the app's default for that kind.",
    affects: ["the toasts, the bell's unread mark and the inbox, on this account everywhere"],
  },
  settings: DELIVERY_LEAVES,
};
