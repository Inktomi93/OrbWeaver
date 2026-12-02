import type { NotificationDelivery, NotificationType } from "#notifications";
import { NOTIFICATION_TYPES } from "#notifications";
import type { CatalogGroup, CatalogLeaf, CatalogSection } from "./types.ts";

/** The kind's name in the pane, and what raising it means for the reader. */
export const NOTIFICATION_KIND_COPY: Readonly<Record<NotificationType, { readonly label: string; readonly summary: string }>> = {
  invite: { label: "Chat invitations", summary: "Someone invited you to a chat." },
  kicked: { label: "Removed from a chat", summary: "A host removed you from a chat." },
  "handoff-nominated": { label: "Offers to take over hosting", summary: "A host asked you to take over hosting their chat." },
  "handoff-accepted": { label: "Someone took over hosting your chat", summary: "Someone accepted the hosting of a chat you hosted." },
  "deferred-turn-dropped": { label: "Replies that could not run", summary: "An AI reply you asked for while the host was away could not run." },
  "automation-notice": { label: "Automation notices", summary: "An automation rule or a plugin posted a notice, or a rule turned itself off." },
  "plugin-disabled": { label: "Plugins turned off", summary: "A plugin was turned off after it kept failing." },
  "plugins-awaiting-consent": { label: "Plugins waiting for permission", summary: "Installed plugins are waiting for you to allow what they ask for." },
  "buddy-proposal-waiting": { label: "Familiar plugins waiting for approval", summary: "Your familiar built a plugin change that waits for you to review it." },
  "buddy-build-landed": { label: "Familiar builds that finished", summary: "Your familiar finished a build that changed nothing to install." },
  "buddy-build-failed": {
    label: "Familiar builds that failed",
    summary: "A build your familiar ran failed, either on its checks or with a fault. Open the build to see what stopped it.",
  },
  "buddy-step-limit": {
    label: "Familiar builds that reached their step limit",
    summary: "A build your familiar ran stopped at its step limit and waits for you. Continue it to go on.",
  },
  "buddy-cap-reached": {
    label: "Familiar builds that reached their limit",
    summary: "A build your familiar ran stopped at its workspace limit and waits for you.",
  },
  "buddy-needs-input": { label: "Familiar questions", summary: "Your familiar stopped a build to ask you something, and your reply starts it again." },
  "buddy-model-unreachable": {
    label: "Familiar builds that could not reach their model",
    summary: "A build your familiar ran stopped because its model could not be reached. Check the connection, then continue.",
  },
  "buddy-build-truncated": {
    label: "Familiar builds that were cut off",
    summary: "A build your familiar ran stopped when its reply was cut off mid-step. Continue it when you are ready.",
  },
};

/** The words each delivery wears in the pane's Select and in the teaching copy. */
export const NOTIFICATION_DELIVERY_LABELS: Readonly<Record<NotificationDelivery, string>> = {
  toast: "Pop up and keep in inbox",
  inbox: "Inbox only",
  mute: "Off",
};

/** The groups the pane sorts its kinds into: who or what raises them. Each is one settings section. */
export const NOTIFICATION_DELIVERY_GROUP_IDS = ["shared-chats", "plugins-and-automations", "replies", "buddy"] as const;
export type NotificationDeliveryGroupId = (typeof NOTIFICATION_DELIVERY_GROUP_IDS)[number];

export const NOTIFICATION_KIND_GROUP: Readonly<Record<NotificationType, NotificationDeliveryGroupId>> = {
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
  "buddy-step-limit": "buddy",
  "buddy-cap-reached": "buddy",
  "buddy-needs-input": "buddy",
  "buddy-model-unreachable": "buddy",
  "buddy-build-truncated": "buddy",
};

const GROUP_COPY: Readonly<Record<NotificationDeliveryGroupId, { readonly label: string; readonly summary: string }>> = {
  "shared-chats": {
    label: "Shared chats",
    summary: "How the notices about chats you share with other people reach you: invitations, removals and hosting changes.",
  },
  "plugins-and-automations": { label: "Plugins and automations", summary: "How the notices from your plugins and automations reach you." },
  replies: { label: "Replies", summary: "How a notice that an AI reply could not run reaches you." },
  buddy: { label: "Your familiar", summary: "How the notices about your familiar's builds and its questions reach you." },
};

/** The section id of one kind group in the config-section registry. */
export type NotificationSectionId = `notification-delivery-${NotificationDeliveryGroupId}`;

export function notificationSectionId(id: NotificationDeliveryGroupId): NotificationSectionId {
  return `notification-delivery-${id}`;
}

/** The leaf id of one kind's row, also its search id and its row address. */
export function notificationLeafId(type: NotificationType): string {
  return `delivery-${type}`;
}

/** The kind's entry of the stored `delivery` map, relative to the `notifications` namespace's own keys. */
export function notificationDeliveryKey(type: NotificationType): string {
  return `delivery.${type}`;
}

function deliveryLeaf(type: NotificationType): CatalogLeaf {
  const { toast, inbox, mute } = NOTIFICATION_DELIVERY_LABELS;
  return {
    label: NOTIFICATION_KIND_COPY[type].label,
    key: notificationDeliveryKey(type),
    keywords: ["notification", "toast", "popup", "inbox", "mute", "silence", "alert"],
    teach: {
      summary: `${NOTIFICATION_KIND_COPY[type].summary} ${toast} shows a notice when it arrives and keeps it in your inbox. ${inbox} keeps it in your inbox without a notice. ${mute} hides it: no notice, no unread mark, and it stays out of your inbox until you change this.`,
      affects: ["what you are shown when this kind of notification arrives, on this account everywhere"],
    },
  };
}

function deliverySection(id: NotificationDeliveryGroupId): CatalogSection & { readonly settings: Readonly<Record<string, CatalogLeaf>> } {
  const kinds = NOTIFICATION_TYPES.filter((type) => NOTIFICATION_KIND_GROUP[type] === id);
  return {
    label: GROUP_COPY[id].label,
    settingsSection: "notifications",
    keywords: ["notification", "notifications", "toast", "popup", "inbox", "mute", "bell"],
    teach: {
      summary: `${GROUP_COPY[id].summary} Each kind pops up and stays in your inbox, stays in your inbox only, or is off. A kind you never set follows the app's default for it.`,
      affects: ["the notices, the bell's unread mark and the inbox, on this account everywhere"],
    },
    settings: Object.fromEntries(kinds.map((type) => [notificationLeafId(type), deliveryLeaf(type)])),
  };
}

export const NOTIFICATIONS_CATALOG = {
  "notification-delivery-shared-chats": deliverySection("shared-chats"),
  "notification-delivery-plugins-and-automations": deliverySection("plugins-and-automations"),
  "notification-delivery-replies": deliverySection("replies"),
  "notification-delivery-buddy": deliverySection("buddy"),
} as const satisfies CatalogGroup & Record<NotificationSectionId, CatalogSection>;
