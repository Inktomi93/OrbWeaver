// All db access for `provider_rows` + `plugin_provider_claims` — the runtime's ProviderStore. An admin row is
// deployment-wide; a plugin row is content a user reaches only through their OWN claim (D147, D265), so one
// user's plugin can never fix, shadow or block a provider id for another. Claim owners come from `plugins`.

import type { AdminProviderView, ProviderDef, ProviderId, Wire } from "@orb/contracts/inference";
import { storedProviderDefSchema } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { pluginProviderClaims, plugins, providerRows, userConnections } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { batchMany } from "@orb/db/query";
import type { BootDatabaseHandle } from "@orb/db/wiring";
import { bootDatabaseForOwner } from "@orb/db/wiring-owner";
import type { ProviderSnapshot } from "@orb/inference";
import type { PluginId, UserId } from "@orb/kit/ids";
import { and, eq, inArray, isNotNull, isNull, notExists, notInArray, sql } from "drizzle-orm";
import { conflictingProviderDefinition, providerDefinitionHash } from "../substrate/provider-definitions.ts";

type ProviderRow = typeof providerRows.$inferSelect;
type ProviderRowInsert = typeof providerRows.$inferInsert;

function toProviderDef(row: ProviderRow): ProviderDef {
  return storedProviderDefSchema.parse({
    id: row.id,
    label: row.label,
    wire: row.wire,
    ...(row.dialect === null ? {} : { dialect: row.dialect }),
    auth: row.auth,
    ...(row.baseUrl === null ? {} : { baseUrl: row.baseUrl }),
    apis: row.apis,
    ...(row.serves === null ? {} : { serves: row.serves }),
    catalog: row.catalog,
    metered: row.metered,
    ...(row.docsUrl === null ? {} : { docsUrl: row.docsUrl }),
    ...(row.features === null ? {} : { features: row.features }),
  });
}

// The columns a definition's fields fill; the hash and provenance (origin, author, stamp) are the writer's.
function definitionColumns(row: ProviderDef): Omit<ProviderRowInsert, "definitionHash" | "originKind" | "originUserId" | "createdAt"> {
  return {
    id: row.id,
    label: row.label,
    wire: row.wire,
    dialect: row.dialect ?? null,
    auth: row.auth,
    baseUrl: row.baseUrl ?? null,
    apis: row.apis,
    serves: row.serves ?? null,
    catalog: row.catalog,
    metered: row.metered,
    docsUrl: row.docsUrl ?? null,
    features: row.features ?? null,
  };
}

function valuesOf(args: {
  readonly row: ProviderDef;
  readonly hash: string;
  readonly origin: ProviderRow["originKind"];
  readonly admin: UserId | null;
  readonly now: number;
}): ProviderRowInsert {
  const { row, hash, origin, admin, now } = args;
  return { ...definitionColumns(row), definitionHash: hash, originKind: origin, originUserId: admin, createdAt: now };
}

/** Unlink every claim whose install is no longer enabled, then reap the plugin definitions no claim holds. The
 *  listing below also joins on `enabled`, so an interrupted reconciliation still serves nothing it should not. */
// the deployment-global provider registry's system reconciliation reads plugin ids authorized by the claim's required FK, across every owner; no request-controlled id reaches this query. Ends if a user-facing door calls this helper or the claim stops FK-anchoring pluginId.
async function reconcilePluginClaims(db: Db): Promise<void> {
  const enabledPlugin = db
    .select({ id: plugins.id })
    .from(plugins)
    .where(and(eq(plugins.id, pluginProviderClaims.pluginId), eq(plugins.status, "enabled")));
  const claimed = db
    .select({ providerId: pluginProviderClaims.providerId })
    .from(pluginProviderClaims)
    .where(and(eq(pluginProviderClaims.providerId, providerRows.id), eq(pluginProviderClaims.definitionHash, providerRows.definitionHash)));
  await db.batch(
    batchMany([
      db
        .update(pluginProviderClaims)
        .set({ pluginId: null })
        .where(and(isNotNull(pluginProviderClaims.pluginId), notExists(enabledPlugin))),
      db.delete(providerRows).where(and(eq(providerRows.originKind, "plugin"), notExists(claimed))),
    ]),
  );
}

/** Admin rows, plus one entry per claim an enabled install serves: the claim's owner and that owner's own
 *  definition. The owner match against `plugins.owner_id` fails closed if a claim ever named another owner. */
export async function listProviderRows(db: Db): Promise<ProviderSnapshot> {
  await reconcilePluginClaims(db);
  const rows = await db.select().from(providerRows).where(eq(providerRows.originKind, "admin"));
  const served = await db
    .select({ ownerId: pluginProviderClaims.ownerId, row: providerRows })
    .from(pluginProviderClaims)
    .innerJoin(plugins, and(eq(plugins.id, pluginProviderClaims.pluginId), eq(plugins.ownerId, pluginProviderClaims.ownerId), eq(plugins.status, "enabled")))
    .innerJoin(providerRows, and(eq(providerRows.id, pluginProviderClaims.providerId), eq(providerRows.definitionHash, pluginProviderClaims.definitionHash)));
  return { rows: rows.map(toProviderDef), installs: served.map(({ ownerId, row }) => ({ ownerId, row: toProviderDef(row) })) };
}

/** Insert the deployment's one admin definition of `row.id`; `false` when the id already has one. The namespace
 *  CHECK keeps a plugin id out of this table's admin rows, so an admin write can never touch a user's claim. */
export async function createAdminProviderRow(db: Db, row: ProviderDef, admin: UserId, now: number): Promise<boolean> {
  const inserted = await db
    .insert(providerRows)
    .values(valuesOf({ row, hash: providerDefinitionHash(row), origin: "admin", admin, now }))
    .onConflictDoNothing()
    .returning({ id: providerRows.id });
  return inserted.length > 0;
}

/** Replace an admin definition in place. Who added it and when stay as they were. The endpoint columns are part
 *  of the predicate: users' sealed credentials ride this id to its base URL, so an edit never moves them (D17). */
export async function updateAdminProviderRow(db: Db, row: ProviderDef): Promise<boolean> {
  const updated = await db
    .update(providerRows)
    .set({ ...definitionColumns(row), definitionHash: providerDefinitionHash(row) })
    .where(
      and(
        eq(providerRows.id, row.id),
        eq(providerRows.originKind, "admin"),
        eq(providerRows.wire, row.wire),
        eq(providerRows.auth, row.auth),
        row.dialect === undefined ? isNull(providerRows.dialect) : eq(providerRows.dialect, row.dialect),
        row.baseUrl === undefined ? isNull(providerRows.baseUrl) : eq(providerRows.baseUrl, row.baseUrl),
      ),
    )
    .returning({ id: providerRows.id });
  return updated.length > 0;
}

// the admin surface counts every owner's connections on a deployment-wide row; only the count leaves this
// query, never a connection or its owner. Ends if a non-admin door calls this.
async function adminProviderViews(db: Db, id?: ProviderId): Promise<AdminProviderView[]> {
  const rows = await db
    .select({
      row: providerRows,
      // Qualified by hand: drizzle renders a column inside `sql` unqualified, and a bare `id` would bind to the
      // subquery's own table.
      connectionCount: sql<number>`(select count(*) from ${userConnections} where ${userConnections}.${sql.identifier("provider_id")} = ${providerRows}.${sql.identifier("id")})`,
    })
    .from(providerRows)
    .where(and(eq(providerRows.originKind, "admin"), id === undefined ? undefined : eq(providerRows.id, id)))
    .orderBy(providerRows.createdAt, providerRows.id);
  return rows.map(({ row, connectionCount }) => ({
    provider: toProviderDef(row),
    originUserId: row.originUserId,
    createdAt: row.createdAt,
    connectionCount,
  }));
}

/** Every admin row with who added it and how many connections, across every user, name it. */
export async function listAdminProviderRows(db: Db): Promise<readonly AdminProviderView[]> {
  return await adminProviderViews(db);
}

/** One admin row as {@link listAdminProviderRows} reads it, or `null` when the id names no admin row. */
export async function fetchAdminProviderRow(db: Db, id: ProviderId): Promise<AdminProviderView | null> {
  const [view] = await adminProviderViews(db, id);
  return view ?? null;
}

/** Whether any owner's connection still names this provider id. */
// an admin provider create asks whether any owner's connection still rides this id; only the boolean leaves, never a
// row, an owner or a count. Ends if a non-admin door calls this or the answer starts carrying a row.
export async function anyConnectionNamesProvider(db: Db, id: ProviderId): Promise<boolean> {
  const rows = await db.select({ id: userConnections.id }).from(userConnections).where(eq(userConnections.providerId, id)).limit(1);
  return rows.length > 0;
}

/** Every owner with a connection on this provider id: the users whose pickers and lists the id's row feeds. */
// a removed admin row is announced to the owners whose connections rode it, so their lists stop offering it live;
// the ids go to the user bus only, never back to the admin caller. Ends if a non-admin door calls this or the answer
// reaches a response.
export async function connectionOwnersOfProvider(db: Db, id: ProviderId): Promise<readonly UserId[]> {
  const rows = await db.selectDistinct({ ownerId: userConnections.ownerId }).from(userConnections).where(eq(userConnections.providerId, id));
  return rows.map((row) => row.ownerId);
}

export async function deleteAdminProviderRow(db: Db, id: ProviderId): Promise<boolean> {
  const removed = await db
    .delete(providerRows)
    .where(and(eq(providerRows.id, id), eq(providerRows.originKind, "admin")))
    .returning({ id: providerRows.id });
  return removed.length > 0;
}

// resolves the OWNER a claim is written for; the pluginId is the lifecycle lane's own install, never request input, and the owner comes from this row rather than from any caller. Ends if a user-facing door passes a pluginId here directly.
async function pluginOwner(db: Db, pluginId: PluginId): Promise<UserId> {
  const [row] = await db.select({ ownerId: plugins.ownerId }).from(plugins).where(eq(plugins.id, pluginId));
  if (row === undefined) {
    throw new Error(`provider claims: plugin ${pluginId} has no row to claim for`);
  }
  return row.ownerId;
}

async function ownerClaims(
  db: Db,
  ownerId: UserId,
  ids: readonly ProviderId[],
): Promise<readonly { readonly id: ProviderId; readonly definitionHash: string }[]> {
  if (ids.length === 0) {
    return [];
  }
  return await db
    .select({ id: pluginProviderClaims.providerId, definitionHash: pluginProviderClaims.definitionHash })
    .from(pluginProviderClaims)
    .where(and(eq(pluginProviderClaims.ownerId, ownerId), inArray(pluginProviderClaims.providerId, [...ids])));
}

/** Link one plugin install's complete provider set to its owner's claims, in one batch. A claim is permanent
 *  for its owner: a changed definition of an id the owner already claimed is refused, because a retained
 *  connection or credential names only the ProviderId and would follow it to the new baseUrl. The check runs before
 *  any write. A plugin claims only ids under its own slug, an owner holds one install per slug, and the plugin
 *  lifecycle lane runs one install's activations one at a time, so no second writer races this owner's claim of
 *  an id (D265). The claim upsert still re-links only a claim with the same definition. */
export async function replacePluginProviderRows(
  db: Db,
  rows: readonly ProviderDef[],
  pluginId: PluginId,
  now: number,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly conflictingId: ProviderId }> {
  const ownerId = await pluginOwner(db, pluginId);
  const desired = rows.map((row) => ({ row, hash: providerDefinitionHash(row) }));
  const ids = desired.map(({ row }) => row.id);
  const conflict = conflictingProviderDefinition(desired, await ownerClaims(db, ownerId, ids));
  if (conflict !== undefined) {
    return { ok: false, conflictingId: conflict };
  }
  const writes: BatchStmt[] = [];
  for (const { row, hash } of desired) {
    writes.push(
      db
        .insert(providerRows)
        .values(valuesOf({ row, hash, origin: "plugin", admin: null, now }))
        .onConflictDoNothing(),
    );
    writes.push(
      db
        .insert(pluginProviderClaims)
        .values({ ownerId, providerId: row.id, definitionHash: hash, pluginId })
        .onConflictDoUpdate({
          target: [pluginProviderClaims.ownerId, pluginProviderClaims.providerId],
          set: { pluginId },
          setWhere: eq(pluginProviderClaims.definitionHash, sql`excluded.definition_hash`),
        }),
    );
  }
  const staleClaim =
    ids.length === 0
      ? eq(pluginProviderClaims.pluginId, pluginId)
      : and(eq(pluginProviderClaims.pluginId, pluginId), notInArray(pluginProviderClaims.providerId, [...ids]));
  writes.push(db.update(pluginProviderClaims).set({ pluginId: null }).where(staleClaim));
  await db.batch(batchMany(writes));
  return { ok: true };
}

/** Move every plugin definition whose stored hash no longer matches its read-back parse (a definition stored
 *  before one of its tasks was retired) to the canonical hash, with every claim on it, tombstones included.
 *  The owner keeps the claim on its id, so the same stripped definition re-links and a changed one is still
 *  refused (D265). Idempotent: a matching hash moves nothing. Returns the number of definitions moved. */
// the boot grant reads every owner's plugin definitions because a definition row has no owner; each claim moves only to the canonical hash of the definition it already names. Ends if a request path calls this.
export async function rehashPluginProviderDefinitions(handle: BootDatabaseHandle): Promise<number> {
  const db = bootDatabaseForOwner(handle);
  const stored = await db.select().from(providerRows).where(eq(providerRows.originKind, "plugin"));
  let moved = 0;
  for (const row of stored) {
    const def = toProviderDef(row);
    const hash = providerDefinitionHash(def);
    if (hash === row.definitionHash) {
      continue;
    }
    // Another owner may already hold the canonical definition, so the insert yields to it; the claims then
    // repoint before the stale row goes, which keeps every claim's foreign key satisfied at each statement.
    await db.batch(
      batchMany([
        db
          .insert(providerRows)
          .values(valuesOf({ row: def, hash, origin: "plugin", admin: null, now: row.createdAt }))
          .onConflictDoNothing(),
        db
          .update(pluginProviderClaims)
          .set({ definitionHash: hash })
          .where(and(eq(pluginProviderClaims.providerId, row.id), eq(pluginProviderClaims.definitionHash, row.definitionHash))),
        db.delete(providerRows).where(and(eq(providerRows.id, row.id), eq(providerRows.definitionHash, row.definitionHash))),
      ]),
    );
    moved += 1;
  }
  return moved;
}

/** The wire of the definition `ownerId` claimed for a plugin provider id, whether an enabled install serves the
 *  claim or it is a tombstone; `undefined` when the owner never claimed the id. The registry serves only enabled
 *  installs, so a reader that must know what a disabled plugin's provider was reads it here. */
export async function claimedProviderWire(db: Db, ownerId: UserId, providerId: ProviderId): Promise<Wire | undefined> {
  const [row] = await db
    .select({ wire: providerRows.wire })
    .from(pluginProviderClaims)
    .innerJoin(providerRows, and(eq(providerRows.id, pluginProviderClaims.providerId), eq(providerRows.definitionHash, pluginProviderClaims.definitionHash)))
    .where(and(eq(pluginProviderClaims.ownerId, ownerId), eq(pluginProviderClaims.providerId, providerId)));
  return row?.wire;
}

/** Unlink every claim this install serves. The claims stay as their owner's tombstones. */
export async function releasePluginProviderClaims(db: Db, pluginId: PluginId): Promise<void> {
  await db.update(pluginProviderClaims).set({ pluginId: null }).where(eq(pluginProviderClaims.pluginId, pluginId));
}
