// All `notifications`-table access (queries only). `seq` is db-driven via a `MAX(seq)+1` scalar subquery,
// never minted in JS. Every read/update WHERE-clause pins `recipientUserId`, so a foreign row matches
// nothing. markRead/dismiss set the timestamp via `COALESCE(col, :now)` so a re-flip keeps the original
// instant.

import type { InboxState, NotificationEvent, NotificationType } from "@orb/contracts/notifications";
import { notificationEventSchema } from "@orb/contracts/notifications";
import type { Db } from "@orb/db";
import { notifications } from "@orb/db";
import type { AwaitableBatchStmt, BatchStmt } from "@orb/db/query";
import { batchMany } from "@orb/db/query";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { NotificationId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, ne, not, notExists, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { z } from "zod";

/** A new notification row — the verb mints `id` + parses the closed `event` + passes its injected clock. */
type NotificationInsert = Pick<typeof notifications.$inferSelect, "id" | "recipientUserId" | "type" | "payload" | "createdAt">;
/** The projected stored-row shape (file-local; the verbs turn it into the `InboxView` contract). */
type NotificationRow = Pick<typeof notifications.$inferSelect, "id" | "type" | "payload" | "seq" | "readAt" | "dismissedAt" | "createdAt">;
type NotificationTextRow = Omit<NotificationRow, "payload"> & Pick<typeof notifications.$inferSelect, "recipientUserId"> & { readonly payload: string };

// The columns every read projects (kept in sync with `NotificationRow`).
const ROW_COLS = {
  id: notifications.id,
  type: notifications.type,
  payload: notifications.payload,
  seq: notifications.seq,
  readAt: notifications.readAt,
  dismissedAt: notifications.dismissedAt,
  createdAt: notifications.createdAt,
} as const;

const TEXT_ROW_COLS = { ...ROW_COLS, recipientUserId: notifications.recipientUserId, payload: sql<string>`${notifications.payload}` };

function decodeNotificationRow(row: NotificationTextRow): NotificationRow {
  const { recipientUserId, ...projected } = row;
  const raw: unknown = JSON.parse(row.payload);
  const payload = notificationEventSchema
    .refine(
      (event) => event.recipientUserId === recipientUserId && event.type === row.type,
      "Stored notification payload does not match its recipient and type",
    )
    .parse(raw);
  return { ...projected, payload };
}

async function loadRecipientSnapshot(
  db: Db,
  recipientUserId: NotificationEvent["recipientUserId"],
  notificationId: NotificationId,
): Promise<{ readonly stored: NotificationTextRow; readonly parsed: NotificationRow } | undefined> {
  const rows = await db
    .select(TEXT_ROW_COLS)
    .from(notifications)
    .where(and(eq(notifications.id, notificationId), eq(notifications.recipientUserId, recipientUserId)))
    .limit(1);
  const row = rows[0];
  return row === undefined ? undefined : { stored: row, parsed: decodeNotificationRow(row) };
}

// Build the durable-first INSERT…RETURNING (unexecuted). File-local — the two executors below own the run.
function buildInsertNotification(db: Db, row: NotificationInsert): AwaitableBatchStmt<NotificationRow[]> {
  return db
    .insert(notifications)
    .values({
      id: row.id,
      recipientUserId: row.recipientUserId,
      type: row.type,
      payload: row.payload,
      createdAt: row.createdAt,
      seq: sql<number>`(select coalesce(max(${notifications.seq}), 0) + 1 from ${notifications} where ${notifications.recipientUserId} = ${row.recipientUserId})`,
    })
    .returning(ROW_COLS);
}

/** UNEXECUTED "dismiss every active row of one type for one recipient" — the supersede half of a
 *  singleton delivery and the whole of a retract. Idempotent by the same `COALESCE` the per-row dismiss
 *  uses, so a row already dismissed keeps its original instant. Returned unexecuted because the supersede
 *  MUST ride the insert's own batch. */
function buildDismissActiveOfType(
  db: Db,
  recipientUserId: NotificationEvent["recipientUserId"],
  type: NotificationType,
  now: number,
): AwaitableBatchStmt<Pick<typeof notifications.$inferSelect, "id">[]> {
  return db
    .update(notifications)
    .set({ dismissedAt: sql`coalesce(${notifications.dismissedAt}, ${now})` })
    .where(and(eq(notifications.recipientUserId, recipientUserId), eq(notifications.type, type), isNull(notifications.dismissedAt)))
    .returning({ id: notifications.id });
}

/** UPDATE the payload of the recipient's ACTIVE row of one type, in place — `seq`, `readAt` and
 *  `createdAt` are untouched, so a QUIET correction of a standing ask's own number never re-badges an inbox
 *  the reader already looked at. Returns the rows it changed: EMPTY means the reader has no active row of
 *  that type, which is a legitimate settled state (they dismissed it) and never a reason to insert one —
 *  resurrecting a dismissed ask is the re-prompt loop the aggregate exists to avoid.
 */
export async function updateActivePayloadOfType(
  db: Db,
  recipientUserId: NotificationEvent["recipientUserId"],
  payload: NotificationEvent,
): Promise<NotificationRow[]> {
  const rows = await db
    .update(notifications)
    .set({ payload })
    .where(and(eq(notifications.recipientUserId, recipientUserId), eq(notifications.type, payload.type), isNull(notifications.dismissedAt)))
    .returning(ROW_COLS);
  return rows;
}

/** Retract a standing ask: dismiss every active row of `type` for `recipientUserId`; returns the rows that
 *  were actually flipped (the caller publishes them, so a live reader re-reads an inbox that no longer
 *  carries the ask). Empty when nothing stood. */
export async function dismissActiveOfType(
  db: Db,
  recipientUserId: NotificationEvent["recipientUserId"],
  type: NotificationType,
  now: number,
): Promise<NotificationRow[]> {
  const current = alias(notifications, "current_notification");
  while (true) {
    const stored = await db
      .select(TEXT_ROW_COLS)
      .from(notifications)
      .where(and(eq(notifications.recipientUserId, recipientUserId), eq(notifications.type, type), isNull(notifications.dismissedAt)));
    if (stored.length === 0) {
      return [];
    }
    const parsed = stored.map(decodeNotificationRow);
    const held = or(...stored.map((row) => and(eq(current.id, row.id), eq(sql<string>`${current.payload}`, row.payload))));
    // Refuse the whole write if a refresh or new ask escaped the validated snapshot; re-read rather than partly withdraw.
    const stable = notExists(
      db
        .select({ id: current.id })
        .from(current)
        .where(
          and(eq(current.recipientUserId, recipientUserId), eq(current.type, type), isNull(current.dismissedAt), held === undefined ? undefined : not(held)),
        ),
    );
    const changed = await db
      .update(notifications)
      .set({ dismissedAt: sql`coalesce(${notifications.dismissedAt}, ${now})` })
      .where(and(eq(notifications.recipientUserId, recipientUserId), eq(notifications.type, type), isNull(notifications.dismissedAt), stable))
      .returning({ id: notifications.id, readAt: notifications.readAt, dismissedAt: notifications.dismissedAt });
    if (changed.length > 0) {
      return changed.flatMap((row) =>
        parsed.filter((prior) => prior.id === row.id).map((prior) => ({ ...prior, readAt: row.readAt, dismissedAt: row.dismissedAt })),
      );
    }
  }
}

/** What rides the INSERT's own batch. `coStatements` is the producer seam (membership transitions);
 *  `supersedeActiveOfSameType` is the singleton seam. Both are statements the INSERT must commit
 *  WITH, never before or after — which is why they are options here rather than two calls at the verb. */
interface InsertNotificationExtras {
  readonly coStatements?: readonly BatchStmt[];
  readonly supersedeActiveOfSameType?: boolean;
}

/** Durable-first INSERT (db-driven monotonic `seq`); returns the stored row.
 *
 *  With extras it becomes ONE `db.batch`: a crash can never leave a producer's membership transition
 *  committed with no durable notification, nor a superseded row dismissed with no replacement (or two
 *  live rows of a type that is supposed to have one). The after-commit bus fan-out is the caller's. */
export async function insertNotification(db: Db, row: NotificationInsert, extras: InsertNotificationExtras = {}): Promise<NotificationRow> {
  const preceding: BatchStmt[] = [...(extras.coStatements ?? [])];
  if (extras.supersedeActiveOfSameType === true) {
    preceding.push(buildDismissActiveOfType(db, row.recipientUserId, row.type, row.createdAt));
  }
  if (preceding.length === 0) {
    const inserted = await buildInsertNotification(db, row);
    return inserted[0] as NotificationRow;
  }
  // The INSERT stays last: a producer's fence statement must lead the batch. The batch erases the INSERT's
  // RETURNING type, so the committed row is read back by its id.
  await db.batch(batchMany([...preceding, buildInsertNotification(db, row)]));
  const committed = await loadRecipientSnapshot(db, row.recipientUserId, row.id);
  if (committed === undefined) {
    throw new DomainInternalFaultError(`notification ${row.id} committed but did not read back`);
  }
  return committed.parsed;
}

// A standing ask's dismissed rows are mostly the producer's supersedes and retractions, which no reader did.
const STANDING_ASK_TYPE: NotificationType = "plugins-awaiting-consent";

interface InboxPageQuery {
  readonly state: InboxState;
  readonly cursor: number | undefined;
  readonly limit: number;
  /** Kinds the recipient muted. Excluded in the WHERE so paging and `nextCursor` see only what the reader sees. */
  readonly withheld: readonly NotificationType[];
}

interface ResumePageQuery {
  readonly afterSeq: number;
  readonly limit: number;
  readonly withheld: readonly NotificationType[];
}

function withholding(withheld: readonly NotificationType[]): SQL | undefined {
  return withheld.length === 0 ? undefined : notInArray(notifications.type, [...withheld]);
}

interface InboxPage {
  readonly rows: NotificationRow[];
  /** The `seq` of the last row READ (decodable or not) when a row follows it, else `null`. */
  readonly nextCursor: number | null;
  /** Dismissed rows whose stored bytes no longer decode; always empty for the active state. */
  readonly unreadable: readonly NotificationId[];
}

/** One inbox page of `state` — recipient-scoped, newest-first by `seq`, paged with `seq < cursor` when a cursor
 *  is given.
 *
 *  The active list is loud: an undecodable row throws, because it may be an actionable ask. The dismissed list is
 *  read-only history, so an undecodable row is skipped and reported in `unreadable`; the cursor is taken from the
 *  rows READ, so a skipped row can neither end the walk early nor strand the rows below it. */
export async function selectInbox(
  db: Db,
  recipientUserId: NotificationEvent["recipientUserId"],
  { state, cursor, limit, withheld }: InboxPageQuery,
): Promise<InboxPage> {
  const scoped = and(
    eq(notifications.recipientUserId, recipientUserId),
    state === "active" ? isNull(notifications.dismissedAt) : and(isNotNull(notifications.dismissedAt), ne(notifications.type, STANDING_ASK_TYPE)),
    cursor === undefined ? undefined : lt(notifications.seq, cursor),
    withholding(withheld),
  );
  // One row past the page proves another follows: a cursor on any full page offers Load more on an exact multiple.
  const read = await db
    .select(TEXT_ROW_COLS)
    .from(notifications)
    .where(scoped)
    .orderBy(desc(notifications.seq))
    .limit(limit + 1);
  const stored = read.slice(0, limit);
  const nextCursor = read.length > limit ? (stored.at(-1)?.seq ?? null) : null;
  if (state === "active") {
    return { rows: stored.map(decodeNotificationRow), nextCursor, unreadable: [] };
  }
  const rows: NotificationRow[] = [];
  const unreadable: NotificationId[] = [];
  for (const row of stored) {
    try {
      rows.push(decodeNotificationRow(row));
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof z.ZodError)) {
        throw error;
      }
      unreadable.push(row.id);
    }
  }
  return { rows, nextCursor, unreadable };
}

/** The RESUME page — recipient-scoped, dismissed excluded, `seq` strictly ABOVE the watermark, OLDEST-first.
 *
 *  THE ASCENDING ORDER IS THE WHOLE POINT. `selectInbox` walks DOWN from the newest row, so a bounded
 *  walk that stops before it reaches the resume watermark has skipped the MIDDLE of the log while holding its
 *  TOP — and a reader that delivers what it holds advances its watermark past rows it never read. Walking UP
 *  from the watermark makes a short page a contiguous PREFIX instead: whatever the caller delivered, the next
 *  page starts exactly one row above it. */
export async function selectInboxSince(
  db: Db,
  recipientUserId: NotificationEvent["recipientUserId"],
  { afterSeq, limit, withheld }: ResumePageQuery,
): Promise<NotificationRow[]> {
  const scoped = and(
    eq(notifications.recipientUserId, recipientUserId),
    isNull(notifications.dismissedAt),
    gt(notifications.seq, afterSeq),
    withholding(withheld),
  );
  const rows = await db.select(TEXT_ROW_COLS).from(notifications).where(scoped).orderBy(asc(notifications.seq)).limit(limit);
  return rows.map(decodeNotificationRow);
}

/** The recipient's active rows of `types`, newest first. Unpaged: the caller names only the kinds that stay listed while open. */
export async function selectActiveOfTypes(
  db: Db,
  recipientUserId: NotificationEvent["recipientUserId"],
  types: readonly NotificationType[],
): Promise<NotificationRow[]> {
  if (types.length === 0) {
    return [];
  }
  const rows = await db
    .select(TEXT_ROW_COLS)
    .from(notifications)
    .where(and(eq(notifications.recipientUserId, recipientUserId), isNull(notifications.dismissedAt), inArray(notifications.type, [...types])))
    .orderBy(desc(notifications.seq));
  return rows.map(decodeNotificationRow);
}

/** Bulk recipient-scoped read-flip: set `readAt` on every one of the caller's unread rows in one UPDATE.
 *  Dismissed rows are included (dismissing doesn't imply read). A withheld kind's rows are left unread: the reader never
 *  saw them, so they return unread if the kind is shown again. `shown` names withheld-kind rows the reader did see, which
 *  are read like any other. Returns the count of rows touched. */
export async function markAllReadScoped(
  db: Db,
  recipientUserId: NotificationEvent["recipientUserId"],
  now: number,
  { withheld, shown }: { readonly withheld: readonly NotificationType[]; readonly shown: readonly NotificationId[] },
): Promise<number> {
  const seen =
    withheld.length === 0
      ? undefined
      : or(notInArray(notifications.type, [...withheld]), shown.length === 0 ? undefined : inArray(notifications.id, [...shown]));
  const updated = await db
    .update(notifications)
    .set({ readAt: now })
    .where(and(eq(notifications.recipientUserId, recipientUserId), isNull(notifications.readAt), seen))
    .returning({ id: notifications.id });
  return updated.length;
}

/** Idempotent recipient-scoped dismiss: `dismissedAt` is set once; a foreign or gone row returns undefined. */
export async function dismissScoped(
  db: Db,
  recipientUserId: NotificationEvent["recipientUserId"],
  notificationId: NotificationId,
  now: number,
): Promise<NotificationRow | undefined> {
  while (true) {
    const snapshot = await loadRecipientSnapshot(db, recipientUserId, notificationId);
    if (snapshot === undefined) {
      return undefined;
    }
    const updated = await db
      .update(notifications)
      .set({ dismissedAt: sql`coalesce(${notifications.dismissedAt}, ${now})` })
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.recipientUserId, recipientUserId),
          eq(sql<string>`${notifications.payload}`, snapshot.stored.payload),
          eq(notifications.type, snapshot.stored.type),
        ),
      )
      .returning({ readAt: notifications.readAt, dismissedAt: notifications.dismissedAt });
    const row = updated[0];
    if (row !== undefined) {
      return { ...snapshot.parsed, ...row };
    }
  }
}
