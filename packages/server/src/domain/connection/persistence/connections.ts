// user_connections queries read JSON as text so the by-id runtime checks ownerId before decoding.
// parseStoredConnection owns the one canonical projection; corrupt bytes never become a writeable stand-in.

import type { UserConnection } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { userConnections, userCredentials } from "@orb/db";
import type { StoredConnectionRead } from "@orb/inference";
import type { UserConnectionId, UserCredentialId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, asc, eq, getTableColumns, isNull, ne, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { StoredConnectionRow } from "../contract/stored.ts";
import { parseStoredConnection } from "../contract/stored.ts";

type ConnectionInsert = typeof userConnections.$inferInsert;

// Drizzle's JSON decoder must not run before the by-id consumer compares the stored owner.
const storedColumns = {
  ...getTableColumns(userConnections),
  declared: sql<string | null>`${userConnections.declared}`,
  transport: sql<string | null>`${userConnections.transport}`,
  promptCache: sql<string | null>`${userConnections.promptCache}`,
};

function storedRead(row: StoredConnectionRow): StoredConnectionRead {
  return {
    ownerId: row.ownerId,
    parse: () => parseStoredConnection(row),
  };
}

/** Owner-scoped fetch of one connection — `null` if missing / not-owned (no existence oracle). */
export async function fetchOwnedConnection(db: Db, ownerId: UserId, connectionId: UserConnectionId): Promise<UserConnection | null> {
  const rows = await db
    .select(storedColumns)
    .from(userConnections)
    .where(and(eq(userConnections.id, connectionId), eq(userConnections.ownerId, ownerId)))
    .limit(1);
  const row = rows[0];
  return row === undefined ? null : parseStoredConnection(row);
}

/** The runtime's `ConnectionStore.get` — BY ID, owner-agnostic: the resolver compares `ownerId` itself and
 *  refuses (and records) a binding that names a stranger's row before calling the explicit parser. */
// THE POST-FETCH ARM, deliberately one frame up. This is the runtime's `ConnectionStore.get` port, and BOTH consumers compare the owner themselves and collapse a foreign row to the SAME leak-free not-found: `resolve/resolve-task.ts#connectionFor` (`connection.ownerId !== funder` → a `connection_owner_mismatch` securityEvent + the identical `NoConnectionError` text) and `inference/index.ts#ownedConnection` (`requireOwned`). An ownerId in this WHERE would DESTROY the mismatch detection — a binding pointing at a stranger's row would read as "absent" and raise no security event. Ends if a caller ever reaches this without an owner comparison of its own.
export async function fetchConnectionById(db: Db, connectionId: UserConnectionId): Promise<StoredConnectionRead | null> {
  const rows = await db.select(storedColumns).from(userConnections).where(eq(userConnections.id, connectionId)).limit(1);
  const row = rows[0];
  return row === undefined ? null : storedRead(row);
}

/** Every connection the user owns, ordered by label for a stable list. */
export async function listOwnedConnections(db: Db, ownerId: UserId): Promise<readonly UserConnection[]> {
  const rows = await db.select(storedColumns).from(userConnections).where(eq(userConnections.ownerId, ownerId)).orderBy(asc(userConnections.label));
  return rows.map(parseStoredConnection);
}

/** Every connection the user owns that signs in with one of their keys. */
export async function listConnectionsOnCredential(db: Db, ownerId: UserId, credentialId: UserCredentialId): Promise<readonly UserConnection[]> {
  const rows = await db
    .select(storedColumns)
    .from(userConnections)
    .where(and(eq(userConnections.ownerId, ownerId), eq(userConnections.credentialId, credentialId)));
  return rows.map(parseStoredConnection);
}

/** The labels the user already holds — the auto-label's collision suffix reads this. */
export async function listOwnedLabels(db: Db, ownerId: UserId): Promise<readonly string[]> {
  const rows = await db.select({ label: userConnections.label }).from(userConnections).where(eq(userConnections.ownerId, ownerId));
  return rows.map((row) => row.label);
}

export async function insertConnection(db: Db, values: ConnectionInsert): Promise<void> {
  await db.insert(userConnections).values(values);
}

/** Owner-scoped FIELD-WISE update (ground5 M6): only the keys present are written. */
export async function updateOwnedConnection(
  db: Db,
  ownerId: UserId,
  connectionId: UserConnectionId,
  patch: Partial<Omit<ConnectionInsert, "id" | "ownerId" | "createdAt">>,
): Promise<void> {
  await db
    .update(userConnections)
    .set(patch)
    .where(and(eq(userConnections.id, connectionId), eq(userConnections.ownerId, ownerId)));
}

type ConnectionPatch = Partial<Omit<ConnectionInsert, "id" | "ownerId" | "createdAt">>;

const labelHolder = alias(userConnections, "restore_label_holder");

/** Put each column `written` set back to its `prior` value, only while that column still holds what was written. The
 *  owner's embedder edits are queued, but a label or cache edit is written at once and the boot seed writes outside the
 *  queue, so a newer write can land before the undo: a column it changed keeps its value, and the columns it left alone
 *  go back. One UPDATE with a guard per column, so the checks and the writes cannot interleave; each value binds
 *  through its column's own encoding, so a JSON column compares as stored text.
 *
 *  @remarks
 *  The undo never fails on a newer write. The owner's label is unique, so a prior label another row took meanwhile
 *  leaves the column as it is. A prior credential deleted meanwhile restores as null, which is what its foreign key's
 *  SET NULL would have left. */
export async function restoreOwnedConnectionIf(
  db: Db,
  ownerId: UserId,
  connectionId: UserConnectionId,
  args: { readonly written: ConnectionPatch; readonly prior: ConnectionPatch },
): Promise<void> {
  const columns = getTableColumns(userConnections);
  const { label, credentialId } = args.prior;
  const holds = (name: keyof ConnectionPatch): SQL => {
    const written = args.written[name];
    const column = columns[name];
    return written === null || written === undefined ? isNull(column) : eq(column, written);
  };
  // The model check answers for the model the row holds, so it goes back with the model whatever a newer write set it
  // to, and stays with a model a newer write moved.
  const guardOf = (name: keyof ConnectionPatch): SQL => holds(name === "modelCheck" && "model" in args.written ? "model" : name);
  const restoredOf = (name: keyof ConnectionPatch): SQL => {
    if (name === "label" && label !== undefined) {
      const taken = db
        .select({ id: labelHolder.id })
        .from(labelHolder)
        .where(and(eq(labelHolder.ownerId, ownerId), eq(labelHolder.label, label), ne(labelHolder.id, connectionId)));
      return sql`case when ${notExists(taken)} then ${sql.param(label, columns.label)} else ${columns.label} end`;
    }
    if (name === "credentialId" && credentialId !== undefined && credentialId !== null) {
      return sql`(select ${userCredentials.id} from ${userCredentials} where ${userCredentials.id} = ${sql.param(credentialId, columns.credentialId)})`;
    }
    return sql`${sql.param(args.prior[name] ?? null, columns[name])}`;
  };
  const guarded = Object.fromEntries(
    // `written` is the patch the verb built, so its keys are patch columns.
    (Object.keys(args.written) as (keyof ConnectionPatch)[]).map((name) => [
      name,
      sql`case when ${guardOf(name)} then ${restoredOf(name)} else ${columns[name]} end`,
    ]),
  );
  await db
    .update(userConnections)
    .set(guarded)
    .where(and(eq(userConnections.id, connectionId), eq(userConnections.ownerId, ownerId)));
}

/** Owner-scoped delete without JSON decoding, so an owner can remove an unreadable row. FK actions remain in SQL. */
export async function deleteOwnedConnection(db: Db, ownerId: UserId, connectionId: UserConnectionId): Promise<boolean> {
  const rows = await db
    .delete(userConnections)
    .where(and(eq(userConnections.id, connectionId), eq(userConnections.ownerId, ownerId)))
    .returning({ id: userConnections.id });
  return rows[0] !== undefined;
}
