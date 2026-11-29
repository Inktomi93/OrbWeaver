// The notification-delivery settings SECTION MODEL — the sections' non-JSX facts: the groups the kinds sit in (each group
// is one settings section with its own `ConfigSubcategory`, shared by the contribution def and the body's `<Section>`
// anchor stamp so neither imports the other), the words each kind and each delivery wear, and the delivery Select's
// options. Every table is a mapped Record over its contract tuple, so a new kind or a new delivery fails tsc until it says
// what the pane reads.
//
// One leaf per kind, each bound to its ENTRY of the stored `delivery` map (`delivery.<kind>`), and each section claims the
// entries of its own kinds. A kind with no stored entry follows the app's default for it, so the row's Reset writes `null`
// over the entry and the kind goes back to following the default.

import type { NotificationDelivery, NotificationType } from "@orb/contracts/notifications";
import { NOTIFICATION_DELIVERIES, NOTIFICATION_DELIVERY_DEFAULTS, NOTIFICATION_TYPES } from "@orb/contracts/notifications";
import type { SelectOption } from "@orb/ui/select/items";
import type { ConfigSettingLeaf, ConfigSubcategory } from "#state";

/** The kind's name in the pane, and what raising it means for the reader. */
const KIND_COPY: Readonly<Record<NotificationType, { readonly label: string; readonly summary: string }>> = {
  invite: { label: "Chat invitations", summary: "Someone invited you to a chat." },
  kicked: { label: "Removed from a chat", summary: "A host removed you from a chat." },
  "handoff-nominated": { label: "Offers to take over hosting", summary: "A host asked you to take over hosting their chat." },
  "handoff-accepted": { label: "Someone took over hosting your chat", summary: "Someone accepted the hosting of a chat you hosted." },
  "deferred-turn-dropped": { label: "Replies that could not run", summary: "An AI reply you asked for while the host was away could not run." },
  "automation-notice": { label: "Automation notices", summary: "An automation rule or a plugin posted a notice, or a rule turned itself off." },
  "plugin-disabled": { label: "Plugins turned off", summary: "A plugin was turned off after it kept failing." },
  "plugins-awaiting-consent": { label: "Plugins waiting for permission", summary: "Installed plugins are waiting for you to allow what they ask for." },
  "buddy-proposal-waiting": { label: "Buddy plugins waiting for approval", summary: "Your buddy built a plugin change that waits for you to review it." },
  "buddy-build-landed": { label: "Buddy builds that finished", summary: "Your buddy finished a build that changed nothing to install." },
  "buddy-build-failed": { label: "Buddy builds that failed", summary: "A build your buddy ran stopped with an error." },
  "buddy-cap-reached": { label: "Buddy builds that reached their cap", summary: "A build your buddy ran reached its token or money cap and waits for you." },
};

const DELIVERY_LABELS: Readonly<Record<NotificationDelivery, string>> = {
  toast: "Pop up and keep in inbox",
  inbox: "Inbox only",
  mute: "Off",
};

/** The delivery Select's options, in the contract's order. */
export const DELIVERY_ITEMS: readonly SelectOption<NotificationDelivery>[] = NOTIFICATION_DELIVERIES.map((value) => ({
  value,
  label: DELIVERY_LABELS[value],
}));

/** The groups the pane sorts its kinds into: who or what raises them. Each is one settings section. */
const DELIVERY_GROUP_IDS = ["shared-chats", "plugins-and-automations", "replies", "buddy"] as const;
type DeliveryGroupId = (typeof DELIVERY_GROUP_IDS)[number];

const GROUP_LABELS: Readonly<Record<DeliveryGroupId, string>> = {
  "shared-chats": "Shared chats",
  "plugins-and-automations": "Plugins and automations",
  replies: "Replies",
  buddy: "Your buddy",
};

const GROUP_SUMMARIES: Readonly<Record<DeliveryGroupId, string>> = {
  "shared-chats": "How the notices about chats you share with other people reach you: invitations, removals and hosting changes.",
  "plugins-and-automations": "How the notices from your plugins and automations reach you.",
  replies: "How a notice that an AI reply could not run reaches you.",
  buddy: "How the notices about your buddy's builds reach you.",
};

const GROUP_GATES: Readonly<Record<DeliveryGroupId, DeliveryGroupGate>> = {
  "shared-chats": "multi-human",
  "plugins-and-automations": "everyone",
  replies: "everyone",
  buddy: "buddy",
};

const KIND_GROUP: Readonly<Record<NotificationType, DeliveryGroupId>> = {
  invite: "shared-chats",
  kicked: "shared-chats",
  "handoff-nominated": "shared-chats",
  "handoff-accepted": "shared-chats",
  "automation-notice": "plugins-and-automations",
  "plugin-disabled": "plugins-and-automations",
  "plugins-awaiting-consent": "plugins-and-automations",
  "deferred-turn-dropped": "replies",
  "buddy-proposal-waiting": "buddy",
  "buddy-build-landed": "buddy",
  "buddy-build-failed": "buddy",
  "buddy-cap-reached": "buddy",
};

export function deliveryKindLabel(type: NotificationType): string {
  return KIND_COPY[type].label;
}

/** The leaf id of one kind's row — also its search id and its `SettingRow` address. */
export function deliveryLeafId(type: NotificationType): string {
  return `delivery-${type}`;
}

/** The kind's entry of the stored `delivery` map, relative to the `notifications` namespace's own keys. */
function deliveryKey(type: NotificationType): string {
  return `delivery.${type}`;
}

/** One kind's stored choice in the Select's own words; a kind with nothing stored reads as the default it follows. */
function deliveryValueLabel(type: NotificationType, value: unknown): string {
  const stored = NOTIFICATION_DELIVERIES.find((delivery) => delivery === value);
  return stored === undefined ? `${DELIVERY_LABELS[NOTIFICATION_DELIVERY_DEFAULTS[type]]} (app default)` : DELIVERY_LABELS[stored];
}

function deliveryLeaf(type: NotificationType): ConfigSettingLeaf {
  return {
    id: deliveryLeafId(type),
    key: deliveryKey(type),
    label: KIND_COPY[type].label,
    keywords: ["notification", "toast", "popup", "inbox", "mute", "silence", "alert"],
    formatValue: (value: unknown): string => deliveryValueLabel(type, value),
    teach: {
      summary: `${KIND_COPY[type].summary} ${DELIVERY_LABELS.toast} shows a notice when it arrives and keeps it in your inbox. ${DELIVERY_LABELS.inbox} keeps it in your inbox without a notice. ${DELIVERY_LABELS.mute} hides it: no notice, no unread mark, and it stays out of your inbox until you change this.`,
      affects: ["what you are shown when this kind of notification arrives, on this account everywhere"],
    },
  };
}

/** Who sees a group's section: everyone, a deployment that can seat a second human (the only place its kinds arrive), or
 *  a viewer who hatched a buddy (D362: nothing of the buddy shows before the hatch). */
const DELIVERY_GROUP_GATES = ["everyone", "multi-human", "buddy"] as const;
export type DeliveryGroupGate = (typeof DELIVERY_GROUP_GATES)[number];

/** One group of the pane's rows: a settings section with its own kinds, claim, nav and gate. */
export interface DeliveryGroup {
  readonly id: DeliveryGroupId;
  readonly label: string;
  readonly gate: DeliveryGroupGate;
  readonly kinds: readonly NotificationType[];
  /** The section's id in the config-section registry. */
  readonly sectionId: string;
  /** The `delivery` entries this section writes, relative to the `notifications` namespace. */
  readonly claimKeys: readonly string[];
  readonly subcategory: ConfigSubcategory;
}

export const DELIVERY_GROUPS: readonly DeliveryGroup[] = DELIVERY_GROUP_IDS.map((id) => {
  const kinds = NOTIFICATION_TYPES.filter((type) => KIND_GROUP[type] === id);
  const sectionId = `notification-delivery-${id}`;
  return {
    id,
    label: GROUP_LABELS[id],
    gate: GROUP_GATES[id],
    kinds,
    sectionId,
    claimKeys: kinds.map(deliveryKey),
    subcategory: {
      id: sectionId,
      label: GROUP_LABELS[id],
      keywords: ["notification", "notifications", "toast", "popup", "inbox", "mute", "bell"],
      teach: {
        summary: `${GROUP_SUMMARIES[id]} Each kind pops up and stays in your inbox, stays in your inbox only, or is off. A kind you never set follows the app's default for it.`,
        affects: ["the notices, the bell's unread mark and the inbox, on this account everywhere"],
      },
      settings: kinds.map(deliveryLeaf),
    },
  };
});
