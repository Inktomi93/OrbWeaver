// domain/notifications — FRONT DOOR: the only legal external import. transport consumes the service
// (list/markAllRead/dismiss + the subscription it builds over this domain's durable table); `EmitNotification`
// (contract/service.ts) is composed at the entry root from `record` + transport's bus and injected into
// chat — notifications never imports chat back. Cross-boundary wire types (the closed `NotificationEvent`
// union + `PresenceView`) are NOT re-declared here — their canonical home is `@orb/contracts/notifications`
// (§7.4); the domain-internal contract shapes are re-exported type-only.

export type { InboxView } from "@orb/contracts/notifications";
export type { PluginNotificationDeliveryDeps } from "./contract/plugin-delivery.ts";
export type { NotificationsService } from "./contract/service.ts";
export { createNotificationsService } from "./service.ts";
export { markAllReadResultSchema, presenceSnapshotSchema } from "./substrate/index.ts";
export { createPluginNotificationDelivery } from "./verbs/plugin-delivery.ts";
export { createRecordAndPublishNotification } from "./verbs/record-and-publish.ts";
