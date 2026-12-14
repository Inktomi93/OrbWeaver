import type { InboxView, ListInboxResult, MarkAllReadResult, NotificationDelivery } from "@orb/contracts/notifications";
import type { Db } from "@orb/db";
import type { IdSource } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { Logger } from "#foundation/observability";
import type { ResolveDeliveryPrefs, ResolveStandingAsks } from "#src/ports/notifications.needs.ts";
import type {
  DeliveryForParams,
  DismissParams,
  ListInboxParams,
  MarkAllReadParams,
  RecordParams,
  RefreshStandingParams,
  ReplaySinceParams,
  RetractParams,
} from "./params.ts";

// The typed API surface: the DI bundle and the 4-verb interface.
// notifications is the per-user durable inbox: the table is the source of truth — durable-first, `record`
// INSERTs the row and the per-user bus fan-out is a separate after-commit concern.

/** The DI bundle every verb closes over, wired at the composition root. */
export interface NotificationsContext {
  db: Db;
  now: Clock;
  readonly idSource: IdSource;
  readonly logger: Logger;
  /** The ONE cross-feature read this domain consumes — which of a page's chat-owned decisions are
   *  still standing, so `list`/`replaySince` can stamp `InboxView.actionable`. Typed in
   *  `@orb/contracts/notifications` and supplied by `entry/compose` from the chat domain; NOT optional, because a
   *  missing resolver would silently answer "nothing is standing" and the bell's dot would go quiet on
   *  exactly the rows it exists for. */
  resolveStandingAsks: ResolveStandingAsks;
  /** The recipient's per-kind delivery choices, read from the settings tier and supplied by `entry/compose`. NOT optional:
   *  a missing resolver would answer "nothing is chosen" and deliver a kind the user muted. */
  resolveDeliveryPrefs: ResolveDeliveryPrefs;
}

/** The verbs. `record`/`retract` are the producer writes (recipient-addressed); markAllRead/dismiss/list
 *  are caller-scoped to `principal.userId` — a user touches only their own inbox. */
export interface NotificationsService {
  /** Durable-first write: INSERT one closed event for its recipient with a db-driven monotonic `seq`,
   *  parsed through the union schema. Returns the stored `InboxView`. */
  record: (params: RecordParams) => Promise<InboxView>;
  /** Correct a STANDING ASK's payload in place — same recipient, same type, `seq`/`readAt`
   *  untouched, so a number that only got smaller never re-badges the bell. Returns the rows it changed;
   *  EMPTY when the reader has no active row of that type (they dismissed it — not a reason to insert).
   *  The GROWING case is `record` with `supersedeActiveOfSameType`, which DOES re-badge. */
  refreshStanding: (params: RefreshStandingParams) => Promise<readonly InboxView[]>;
  /** Withdraw a STANDING ASK the producer no longer has: dismiss every active row of `type` for
   *  `recipientUserId`, idempotently, and return the rows actually flipped so the caller can publish them.
   *  Recipient-addressed like `record` — `dismiss` is the reader's caller-scoped act, this is the
   *  producer's. */
  retract: (params: RetractParams) => Promise<readonly InboxView[]>;
  /** Mark every one of the caller's currently-unread notifications read, in one db UPDATE. Returns the
   *  count of rows actually flipped. */
  markAllRead: (params: MarkAllReadParams) => Promise<MarkAllReadResult>;
  /** Dismiss one of the caller's notifications (idempotent). Removes it from the active `list`. */
  dismiss: (params: DismissParams) => Promise<InboxView>;
  /** The caller's own active inbox (dismissed excluded), newest-first, cursor-paged on `seq`. */
  list: (params: ListInboxParams) => Promise<ListInboxResult>;
  /** The RESUME read behind the socket's `notifications` room: the caller's own active rows with
   *  `seq > afterSeq`, ASCENDING, at most `limit` (clamped to the shared `NOTIFICATIONS_LIST_MAX_LIMIT`
   *  ceiling, exactly as `list` is). A short page means the log is exhausted.
   *
   *  IT IS A SEPARATE READ FROM `list` BECAUSE THE DIRECTION IS THE CONTRACT. `list` serves a UI that pages
   *  DOWN from the newest row; a resume pages UP from what the reader last delivered, so any prefix of the
   *  answer is a complete answer for that prefix. Resuming through `list` cannot be made safe by a bigger
   *  bound — it can only make the silently-skipped middle rarer. */
  replaySince: (params: ReplaySinceParams) => Promise<readonly InboxView[]>;
  /** How one kind reaches one recipient right now: their stored choice, else the kind's default. The live room asks it
   *  per arrival, so a muted kind raises no frame and a toast kind raises a toasting one. `record` is unaffected: the
   *  row is always written, and `list` and `replaySince` withhold a muted kind. */
  deliveryFor: (params: DeliveryForParams) => Promise<NotificationDelivery>;
}
