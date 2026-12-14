import type { NotificationEvent } from "@orb/contracts/notifications";

/** The producer-facing op a producer injects to deliver a notification — the one cross-feature edge. `emit`
 *  = `record` (the durable INSERT) + the after-commit per-user bus fan-out, durable-first (the INSERT
 *  happens before any fan-out, so the event is deliverable from the table alone). Composed at `entry/` from
 *  this domain's `record` + transport's bus. */
export type EmitNotification = (event: NotificationEvent) => Promise<void>;
