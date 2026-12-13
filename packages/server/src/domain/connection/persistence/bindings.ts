// All db access for `connection_bindings` (queries only). The actor is spelled ONCE here as the
// `(actorKind, actorId)` pair the runtime's `BindingStore.lookup` uses; each arm's partial unique is the upsert's
// conflict target — the tree's NULL-distinctness idiom, never a coalesce expression.

import type { BindingActorKey, ConnectionBinding, RoutableTask } from "@orb/contracts/inference";
import { connectionBindingSchema } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { connectionBindings, userConnections } from "@orb/db";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { ConnectionBindingId, UserConnectionId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

type BindingRow = typeof connectionBindings.$inferSelect;

function toBinding(row: BindingRow): ConnectionBinding {
  return connectionBindingSchema.parse(row);
}

/** The WHERE for one actor — its kind + the one id column that kind sets. */
function actorWhere(actor: BindingActorKey): ReturnType<typeof and> {
  if (actor.actorKind === "user") {
    return and(eq(connectionBindings.actorKind, "user"), eq(connectionBindings.userId, actor.actorId));
  }
  if (actor.actorKind === "automation-rule") {
    return and(eq(connectionBindings.actorKind, "automation-rule"), eq(connectionBindings.ruleId, actor.actorId));
  }
  return and(eq(connectionBindings.actorKind, "plugin-grant"), eq(connectionBindings.pluginId, actor.actorId));
}

/** The id columns one actor's row carries (the kind-shape CHECK's shape). */
function actorColumns(actor: BindingActorKey): Pick<BindingRow, "actorKind" | "userId" | "ruleId" | "pluginId"> {
  if (actor.actorKind === "user") {
    return { actorKind: "user", userId: actor.actorId, ruleId: null, pluginId: null };
  }
  if (actor.actorKind === "automation-rule") {
    return { actorKind: "automation-rule", userId: null, ruleId: actor.actorId, pluginId: null };
  }
  return { actorKind: "plugin-grant", userId: null, ruleId: null, pluginId: actor.actorId };
}

/** The runtime's `BindingStore.lookup`: ONE indexed read per fold hop. */
export async function lookupBinding(db: Db, actor: BindingActorKey, task: RoutableTask): Promise<ConnectionBinding | null> {
  const rows = await db
    .select()
    .from(connectionBindings)
    .where(and(actorWhere(actor), eq(connectionBindings.task, task)))
    .limit(1);
  const row = rows[0];
  return row === undefined ? null : toBinding(row);
}

export async function listBindingsForActor(db: Db, actor: BindingActorKey): Promise<readonly ConnectionBinding[]> {
  const rows = await db.select().from(connectionBindings).where(actorWhere(actor));
  return rows.map(toBinding);
}

/** Put one actor's binding back to the row `to` held, only while it still points at `from`: undoing a write never
 *  overwrites a newer write that landed after it. One conditional statement, so the check and the write cannot
 *  interleave. A `to` connection removed meanwhile restores as null, which is what the binding's foreign key would
 *  have left. A `to` of `null` means the write created the row, so the undo deletes it: an explicit none would read as
 *  the user's choice, which the local-light seed never overwrites. */
export async function restoreBindingIf(
  db: Db,
  args: {
    readonly actor: BindingActorKey;
    readonly task: RoutableTask;
    readonly from: UserConnectionId | null;
    readonly to: Pick<ConnectionBinding, "connectionId"> | null;
  },
): Promise<void> {
  const holdsFrom = args.from === null ? isNull(connectionBindings.connectionId) : eq(connectionBindings.connectionId, args.from);
  const where = and(actorWhere(args.actor), eq(connectionBindings.task, args.task), holdsFrom);
  if (args.to === null) {
    await db.delete(connectionBindings).where(where);
    return;
  }
  const prior = args.to.connectionId;
  await db
    .update(connectionBindings)
    .set({ connectionId: prior === null ? null : sql`(select ${userConnections.id} from ${userConnections} where ${userConnections.id} = ${prior})` })
    .where(where);
}

/** Delete one actor's binding row for a task; absent is a no-op. */
export async function deleteBinding(db: Db, actor: BindingActorKey, task: RoutableTask): Promise<void> {
  await db.delete(connectionBindings).where(and(actorWhere(actor), eq(connectionBindings.task, task)));
}

/** The conflict target of one actor's partial unique index: its id column and task, under the arm's predicate. SQLite
 *  matches the predicate textually, so the kind is a literal in the SQL, never a bound parameter. */
function conflictArm(actor: BindingActorKey): { readonly target: [SQLiteColumn, SQLiteColumn]; readonly targetWhere: SQL } {
  if (actor.actorKind === "user") {
    return { target: [connectionBindings.userId, connectionBindings.task], targetWhere: sql`${connectionBindings.actorKind} = 'user'` };
  }
  if (actor.actorKind === "automation-rule") {
    return { target: [connectionBindings.ruleId, connectionBindings.task], targetWhere: sql`${connectionBindings.actorKind} = 'automation-rule'` };
  }
  return { target: [connectionBindings.pluginId, connectionBindings.task], targetWhere: sql`${connectionBindings.actorKind} = 'plugin-grant'` };
}

/** Upsert one actor's binding for a task. The insert's conflict arm is the actor's partial unique, so an existing row is
 *  re-pointed in place (never a second row) and two first binds that interleave both land, the later write winning.
 *  Returns the row as written. */
export async function upsertBinding(
  db: Db,
  args: { readonly id: ConnectionBindingId; readonly actor: BindingActorKey; readonly task: RoutableTask; readonly connectionId: UserConnectionId | null },
): Promise<ConnectionBinding> {
  const rows = await db
    .insert(connectionBindings)
    .values({ id: args.id, ...actorColumns(args.actor), task: args.task, connectionId: args.connectionId })
    .onConflictDoUpdate({ ...conflictArm(args.actor), set: { connectionId: args.connectionId } })
    .returning();
  const [row] = rows;
  if (row === undefined) {
    throw new DomainInternalFaultError("the binding upsert returned no row");
  }
  return toBinding(row);
}
