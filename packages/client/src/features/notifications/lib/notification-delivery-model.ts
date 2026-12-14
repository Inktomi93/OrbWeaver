// The notification-delivery settings SECTION MODEL — the sections' non-JSX facts: the groups the kinds sit in (each group
// is one settings section with its own `ConfigSubcategory`, shared by the contribution def and the body's `<Section>`
// anchor stamp so neither imports the other) and the delivery Select's options. The words each kind, group and delivery
// wear are the settings catalog's (`NOTIFICATIONS_CATALOG`), a mapped Record over its contract tuple, so a new kind or a
// new delivery fails tsc until it says what the pane reads.
//
// One leaf per kind, each bound to its ENTRY of the stored `delivery` map (`delivery.<kind>`), and each section claims the
// entries of its own kinds. A kind with no stored entry follows the app's default for it, so the row's Reset writes `null`
// over the entry and the kind goes back to following the default.

import type { NotificationDelivery, NotificationType } from "@orb/contracts/notifications";
import { NOTIFICATION_DELIVERIES, NOTIFICATION_DELIVERY_DEFAULTS, NOTIFICATION_TYPES } from "@orb/contracts/notifications";
import type { NotificationDeliveryGroupId } from "@orb/contracts/settings-catalog";
import {
  CONFIG_CATALOG,
  NOTIFICATION_DELIVERY_GROUP_IDS,
  NOTIFICATION_DELIVERY_LABELS,
  NOTIFICATION_KIND_COPY,
  NOTIFICATION_KIND_GROUP,
  notificationDeliveryKey,
  notificationLeafId,
} from "@orb/contracts/settings-catalog";
import type { SelectOption } from "@orb/ui/select/items";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";
import { notificationSectionId } from "./notifications.ts";

export function deliveryKindLabel(type: NotificationType): string {
  return NOTIFICATION_KIND_COPY[type].label;
}

/** The delivery Select's options, in the contract's order. */
export const DELIVERY_ITEMS: readonly SelectOption<NotificationDelivery>[] = NOTIFICATION_DELIVERIES.map((value) => ({
  value,
  label: NOTIFICATION_DELIVERY_LABELS[value],
}));

/** One kind's stored choice in the Select's own words; a kind with nothing stored reads as the default it follows. */
function deliveryValueLabel(type: NotificationType, value: unknown): string {
  const stored = NOTIFICATION_DELIVERIES.find((delivery) => delivery === value);
  return stored === undefined ? `${NOTIFICATION_DELIVERY_LABELS[NOTIFICATION_DELIVERY_DEFAULTS[type]]} (app default)` : NOTIFICATION_DELIVERY_LABELS[stored];
}

/** Who sees a group's section: everyone, a deployment that can seat a second human (the only place its kinds arrive), or
 *  a viewer who hatched a buddy (D362: nothing of the buddy shows before the hatch). */
const DELIVERY_GROUP_GATES = ["everyone", "multi-human", "buddy"] as const;
export type DeliveryGroupGate = (typeof DELIVERY_GROUP_GATES)[number];

const GROUP_GATES: Readonly<Record<NotificationDeliveryGroupId, DeliveryGroupGate>> = {
  "shared-chats": "multi-human",
  "plugins-and-automations": "everyone",
  replies: "everyone",
  buddy: "buddy",
};

/** One group of the pane's rows: a settings section with its own kinds, claim, nav and gate. */
export interface DeliveryGroup {
  readonly id: NotificationDeliveryGroupId;
  readonly label: string;
  readonly gate: DeliveryGroupGate;
  readonly kinds: readonly NotificationType[];
  /** The section's id in the config-section registry. */
  readonly sectionId: string;
  /** The `delivery` entries this section writes, relative to the `notifications` namespace. */
  readonly claimKeys: readonly string[];
  readonly subcategory: ConfigSubcategory;
}

export const DELIVERY_GROUPS: readonly DeliveryGroup[] = NOTIFICATION_DELIVERY_GROUP_IDS.map((id) => {
  const kinds = NOTIFICATION_TYPES.filter((type) => NOTIFICATION_KIND_GROUP[type] === id);
  const sectionId = notificationSectionId(id);
  const subcategory = configSubcategory(CONFIG_CATALOG.notifications, sectionId, {
    leaves: Object.fromEntries(kinds.map((type) => [notificationLeafId(type), { formatValue: (value: unknown): string => deliveryValueLabel(type, value) }])),
  });
  return {
    id,
    label: subcategory.label,
    gate: GROUP_GATES[id],
    kinds,
    sectionId,
    claimKeys: kinds.map(notificationDeliveryKey),
    subcategory,
  };
});
