// All db access for `connection_bindings` (queries only). The actor is spelled ONCE here as the
// `(actorKind, actorId)` pair the runtime's `BindingStore.lookup` uses; each arm's partial unique makes the
// upsert's conflict target — the tree's NULL-distinctness idiom, never a coalesce expression.

import type { BindingActorKey, ConnectionBinding, RoutableTask } from "@orb/contracts/inference";
import { connectionBindingSchema } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { connectionBindings } from "@orb/db";
import type { ConnectionBindingId, UserConnectionId } from "@orb/kit/ids";
import { and, eq, isNull } from "drizzle-orm";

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

/** Put one actor's binding back to `to`, only while it still points at `from`: undoing a write never overwrites a
 *  newer write that landed after it. One conditional UPDATE, so the check and the write cannot interleave. */
export async function restoreBindingIf(
  db: Db,
  args: { readonly actor: BindingActorKey; readonly task: RoutableTask; readonly from: UserConnectionId | null; readonly to: UserConnectionId | null },
): Promise<void> {
  const holdsFrom = args.from === null ? isNull(connectionBindings.connectionId) : eq(connectionBindings.connectionId, args.from);
  await db
    .update(connectionBindings)
    .set({ connectionId: args.to })
    .where(and(actorWhere(args.actor), eq(connectionBindings.task, args.task), holdsFrom));
}

/** Delete one actor's binding row for a task; absent is a no-op. */
export async function deleteBinding(db: Db, actor: BindingActorKey, task: RoutableTask): Promise<void> {
  await db.delete(connectionBindings).where(and(actorWhere(actor), eq(connectionBindings.task, task)));
}

/** Upsert one actor's binding for a task — the per-arm partial unique is the conflict target, so an existing
 *  row is re-pointed in place (never a second row). Returns the row as written. */
export async function upsertBinding(
  db: Db,
  args: { readonly id: ConnectionBindingId; readonly actor: BindingActorKey; readonly task: RoutableTask; readonly connectionId: UserConnectionId | null },
): Promise<ConnectionBinding> {
  const existing = await lookupBinding(db, args.actor, args.task);
  if (existing !== null) {
    await db.update(connectionBindings).set({ connectionId: args.connectionId }).where(eq(connectionBindings.id, existing.id));
    return { ...existing, connectionId: args.connectionId };
  }
  const columns = actorColumns(args.actor);
  await db.insert(connectionBindings).values({ id: args.id, ...columns, task: args.task, connectionId: args.connectionId });
  return toBinding({ id: args.id, ...columns, task: args.task, connectionId: args.connectionId });
}
