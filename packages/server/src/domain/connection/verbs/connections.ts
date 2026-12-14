// verbs: list · get · create · update · remove — the `user_connections` WRITER (the one home; the runtime only
// reads). Every refusal is validation at the write seam, so a stored row is coherent by construction and the
// resolver never re-decides it: the provider is one the owner may use, the `api` is one the row lists, an
// endpoint row carries a URL (a hosted one does not), the URL parses and passes the F12 admission, the
// credential is the caller's, and the label is unique per owner (auto-minted `<provider> · <model>`,
// collision-suffixed).
// (§10-4) a write that moves one of the caller's vector SPACES onto a space that can embed awaits
// `settleEmbedSpace`, which syncs the owner's stored target and queues the rebuild if it moved. The
// filter is a before/after comparison of the resolved space tags (`substrate/embed-space.ts`), NOT a
// column diff: the space is derived from the row's model AND its resolved capability, so a provider or
// `declared` patch can move it without touching `model`, and an unrelated `declared` edit moves nothing.

import type { ConnectionView, DeclaredCapability, UserConnection } from "@orb/contracts/inference";
import { providerDisplayLabel, withOwnRoutes } from "@orb/contracts/inference";
import { isConstraintViolation } from "@orb/db/query";
import type { ModelId, UserConnectionId, UserId } from "@orb/kit/ids";
import { ConnectionNotFoundError } from "../contract/errors.ts";
import type { ConnectionFields, CreateConnectionParams, UpdateConnectionParams } from "../contract/params.ts";
import type { EmbedSpaces } from "../contract/results.ts";
import type { ConnectionContext, ConnectionService } from "../contract/service.ts";
import { lookupBinding } from "../persistence/bindings.ts";
import {
  deleteOwnedConnection,
  fetchOwnedConnection,
  insertConnection,
  listOwnedConnections,
  listOwnedLabels,
  restoreOwnedConnectionIf,
  updateOwnedConnection,
} from "../persistence/connections.ts";
import { requireBaseUrl, requireCredential, requireProvider } from "../substrate/admission.ts";
import { tasksShownTo } from "../substrate/buddy-role.ts";
import { mintConnectionLabel } from "../substrate/connection.ts";
import { requireApi, requireCatalogModel, requireDeclaredRoutes, requireModelId, validatedPatch, withPickedRoutes } from "../substrate/connection-patch.ts";
import { SPACE_PATCH_FIELDS, settleEmbedSpace, VECTOR_TASKS, vectorSpacesOf } from "../substrate/embed-space.ts";
import type { createOwnerWriteQueue } from "../substrate/owner-queue.ts";

type OwnerWriteQueue = ReturnType<typeof createOwnerWriteQueue>;

// A list read: the kind comes from what the mirrors already hold, so a server that does not answer never holds the list.
// A row just created reads its server's list when neither a held fact nor its declaration says what the model is, since
// the create emptied that mirror and the add dialog binds Chat from these tasks: a listed image model must not read as
// the floor's chat model. A failed read keeps the held facts.
async function toView(ctx: ConnectionContext, row: UserConnection, read: "held" | "list" = "held"): Promise<ConnectionView> {
  const provider = ctx.runtime.providers.registry.get(row.providerId, row.ownerId);
  const tasks = await tasksShownTo(
    ctx,
    row.ownerId,
    await ctx.runtime.modelTasks(row, read === "held" ? { reach: "held" } : { reach: "held", listWhenCold: true }),
  );
  // Read after the tasks, so a row just created has had its list read before its retirement is looked up.
  const retirement = await ctx.runtime.modelRetirement(row);
  return {
    ...row,
    providerLabel: provider === undefined ? row.providerId : providerDisplayLabel(provider),
    tasks,
    ...(retirement === undefined ? {} : { retirement }),
  };
}

async function requireOwnedRow(ctx: ConnectionContext, ownerId: UserId, connectionId: UserConnectionId): Promise<UserConnection> {
  const row = await fetchOwnedConnection(ctx.db, ownerId, connectionId);
  if (row === null) {
    throw new ConnectionNotFoundError(connectionId);
  }
  return row;
}

function createList(ctx: ConnectionContext): ConnectionService["list"] {
  return async (params): Promise<readonly ConnectionView[]> =>
    await Promise.all((await listOwnedConnections(ctx.db, params.principal.userId)).map((row) => toView(ctx, row)));
}

function createGet(ctx: ConnectionContext): ConnectionService["get"] {
  return async (params): Promise<ConnectionView> => toView(ctx, await requireOwnedRow(ctx, params.principal.userId, params.connectionId));
}

type NewRow = Omit<Parameters<typeof insertConnection>[1], "label">;

// Creates that run at once each read a label as free, and the owner-and-label unique index refuses the later
// inserts. A refusal means a competing row landed, so the next read mints past it and every retry sees strictly
// more taken labels. A refusal that re-mints the label that just failed is no such race and leaves as it came.
async function insertAtFreeLabel(
  ctx: ConnectionContext,
  target: { readonly provider: Parameters<typeof mintConnectionLabel>[0]; readonly model: ModelId; readonly typed: string | undefined },
  row: NewRow,
  refused?: { readonly label: string; readonly error: unknown },
): Promise<void> {
  const label = mintConnectionLabel(target.provider, target.model, await listOwnedLabels(ctx.db, row.ownerId), target.typed);
  if (refused?.label === label) {
    throw refused.error;
  }
  try {
    await insertConnection(ctx.db, { ...row, label });
  } catch (error) {
    if (isConstraintViolation(error)?.kind !== "unique") {
      throw error;
    }
    await insertAtFreeLabel(ctx, target, row, { label, error });
  }
}

/** The row's writable columns from a create: every `ConnectionFields` key but the label, which `insertAtFreeLabel` mints.
 *  A field added to `ConnectionFields` fails `tsc` here until create writes it. */
function createColumns(
  params: CreateConnectionParams,
  validated: Pick<UserConnection, "providerId" | "model" | "api"> & { readonly declared: DeclaredCapability | null | undefined },
): { readonly [K in Exclude<keyof ConnectionFields, "label">]-?: UserConnection[Extract<K, keyof UserConnection>] } {
  return {
    providerId: validated.providerId,
    credentialId: params.credentialId,
    baseUrl: params.baseUrl,
    model: validated.model,
    api: validated.api,
    declared: validated.declared ?? null,
    transport: params.transport ?? null,
    modelCheck: params.modelCheck ?? "unchecked",
    allowBackground: params.allowBackground ?? false,
    promptCache: params.promptCache ?? null,
  };
}

function createCreate(ctx: ConnectionContext): ConnectionService["create"] {
  return async (params: CreateConnectionParams): Promise<ConnectionView> => {
    const ownerId = params.principal.userId;
    const provider = requireProvider(ctx, ownerId, params.providerId);
    const api = params.api ?? "auto";
    const declared = withPickedRoutes(params.declared);
    requireApi(withOwnRoutes(provider, declared), api);
    requireDeclaredRoutes(provider, declared, null);
    await requireBaseUrl(ctx, provider, params.baseUrl);
    await requireCredential(ctx, ownerId, params.credentialId, provider);
    const model = requireModelId(params.model);
    requireCatalogModel(ctx, ownerId, provider, model);
    const now = ctx.now();
    const id = ctx.newConnectionId();
    await insertAtFreeLabel(
      ctx,
      { provider, model, typed: params.label },
      {
        id,
        ownerId,
        ...createColumns(params, { providerId: provider.id, model, api, declared }),
        createdAt: now,
        updatedAt: now,
      },
    );
    await ctx.audit(
      { actorUserId: ownerId, action: "connection.create", entityType: "connection", entityId: id, metadata: { providerId: provider.id, model } },
      now,
    );
    const created = await requireOwnedRow(ctx, ownerId, id);
    // A new row asks the server again too: a model pulled since its mirror was warmed is absent from it, and
    // an absent model reads the generic floor instead of what its server states.
    await ctx.runtime.catalogs.invalidateEndpoint(created);
    ctx.emitUserEvent(ownerId, { type: "connectionsChanged" });
    return toView(ctx, created, "list");
  };
}

/** The row's own values for every column a patch writes: what undoing that patch writes back. */
function priorColumns(row: UserConnection, patch: Partial<UserConnection>): Partial<UserConnection> {
  return Object.fromEntries(Object.keys(patch).map((column) => [column, row[column as keyof UserConnection]]));
}

/** Is the row the owner's own text or picture embedder? Only then can its write move the owner's embed space. */
async function backsVectorRole(ctx: ConnectionContext, ownerId: UserId, connectionId: UserConnectionId): Promise<boolean> {
  const actor = { actorKind: "user", actorId: ownerId } as const;
  for (const task of VECTOR_TASKS) {
    if ((await lookupBinding(ctx.db, actor, task))?.connectionId === connectionId) {
      return true;
    }
  }
  return false;
}

/** Run a row removal in the owner's write queue when the row backs a vector role, so it cannot land inside another
 *  write's probe; a removal moves no space, so an unbound row's is made at once. */
async function rowWrite<T>(
  ctx: ConnectionContext,
  ownerWrites: OwnerWriteQueue,
  target: { readonly ownerId: UserId; readonly connectionId: UserConnectionId },
  write: () => Promise<T>,
): Promise<T> {
  return (await backsVectorRole(ctx, target.ownerId, target.connectionId)) ? await ownerWrites(target.ownerId, write) : await write();
}

/** An update that can change an embed space waits its turn in the owner's write queue, and only there asks whether a
 *  vector role reads the row: asked before, a binding of the row could land between the answer and the write, leaving
 *  an unprobed width on a bound row. Any other update (a label, the prompt cache) changes nothing a probe checks, so it is
 *  written at once and never waits on a slow embedder check. */
function createUpdate(ctx: ConnectionContext, ownerWrites: OwnerWriteQueue): ConnectionService["update"] {
  return async (params: UpdateConnectionParams): Promise<ConnectionView> => {
    const ownerId = params.principal.userId;
    if (!SPACE_PATCH_FIELDS.some((field) => params.patch[field] !== undefined)) {
      return await updateRow(ctx, params, false);
    }
    return await ownerWrites(ownerId, async () => await updateRow(ctx, params, await backsVectorRole(ctx, ownerId, params.connectionId)));
  };
}

/** A key this connection alone uses carries the connection's name on its card, so a rename moves it too. A key
 *  other connections share is named for none of them and stays. */
async function keyFollowsRename(
  ctx: ConnectionContext,
  principal: UpdateConnectionParams["principal"],
  rows: { readonly before: UserConnection; readonly after: UserConnection },
): Promise<void> {
  const { before, after } = rows;
  if (after.credentialId === null || after.label === before.label) {
    return;
  }
  const sharers = (await listOwnedConnections(ctx.db, principal.userId)).filter((other) => other.credentialId === after.credentialId && other.id !== after.id);
  if (sharers.length === 0) {
    await ctx.relabelCredential({ principal, credentialId: after.credentialId, from: before.label, to: after.label });
  }
}

async function updateRow(ctx: ConnectionContext, params: UpdateConnectionParams, backsVector: boolean): Promise<ConnectionView> {
  const ownerId = params.principal.userId;
  const row = await requireOwnedRow(ctx, ownerId, params.connectionId);
  const patch = await validatedPatch(ctx, ownerId, row, params.patch);
  const now = ctx.now();
  if (backsVector) {
    await updateVectorRow(ctx, params.principal, { row, patch, now });
  } else {
    // No vector role reads this row, so its write cannot move a space; resolving the bound embedder to compare would
    // dial that embedder's host for nothing.
    await updateOwnedConnection(ctx.db, ownerId, row.id, { ...patch, updatedAt: now });
  }
  await ctx.audit(
    { actorUserId: ownerId, action: "connection.update", entityType: "connection", entityId: row.id, metadata: { fields: Object.keys(params.patch) } },
    now,
  );
  const saved = await requireOwnedRow(ctx, ownerId, row.id);
  await keyFollowsRename(ctx, params.principal, { before: row, after: saved });
  // A save is the user's "ask the server again": the row's advertised facts are re-read on its next resolve.
  await ctx.runtime.catalogs.invalidateEndpoint(saved);
  ctx.emitUserEvent(ownerId, { type: "connectionsChanged" });
  return toView(ctx, saved);
}

/** Write a row a vector role reads, and settle the embed space it may have moved: refused, the write is undone. */
async function updateVectorRow(
  ctx: ConnectionContext,
  principal: UpdateConnectionParams["principal"],
  write: { readonly row: UserConnection; readonly patch: Partial<UserConnection>; readonly now: number },
): Promise<void> {
  const { row, patch, now } = write;
  const ownerId = principal.userId;
  // Snapshot BEFORE the write: after it, "what did this used to resolve to" is unanswerable.
  const before: EmbedSpaces = await vectorSpacesOf(ctx, principal);
  await updateOwnedConnection(ctx.db, ownerId, row.id, { ...patch, updatedAt: now });
  try {
    await settleEmbedSpace(ctx, {
      ownerId,
      before,
      after: await vectorSpacesOf(ctx, principal),
      undo: async () => {
        await restoreOwnedConnectionIf(ctx.db, ownerId, row.id, {
          written: { ...patch, updatedAt: now },
          prior: { ...priorColumns(row, patch), updatedAt: row.updatedAt },
        });
      },
    });
  } catch (error) {
    // The refused write's server was asked for its facts and may have failed; a retry once it is up must ask again.
    await ctx.runtime.catalogs.invalidateEndpoint({ ...row, ...patch });
    throw error;
  }
}

function createRemove(ctx: ConnectionContext, ownerWrites: OwnerWriteQueue): ConnectionService["remove"] {
  return (params): Promise<void> =>
    rowWrite(ctx, ownerWrites, { ownerId: params.principal.userId, connectionId: params.connectionId }, async () => {
      const ownerId = params.principal.userId;
      // No embed-space trigger: the delete sets every binding on the row to nothing, and nothing can embed there.
      if (!(await deleteOwnedConnection(ctx.db, ownerId, params.connectionId))) {
        throw new ConnectionNotFoundError(params.connectionId);
      }
      await ctx.audit({ actorUserId: ownerId, action: "connection.remove", entityType: "connection", entityId: params.connectionId }, ctx.now());
      ctx.emitUserEvent(ownerId, { type: "connectionsChanged" });
    });
}

/** The slice of `ConnectionService` this grouped file owns. */
type ConnectionRowVerbs = Pick<ConnectionService, "list" | "get" | "create" | "update" | "remove">;

/** The `user_connections` verb bundle (one factory named for the file). */
export function createConnections(ctx: ConnectionContext, ownerWrites: OwnerWriteQueue): ConnectionRowVerbs {
  return {
    list: createList(ctx),
    get: createGet(ctx),
    create: createCreate(ctx),
    update: createUpdate(ctx, ownerWrites),
    remove: createRemove(ctx, ownerWrites),
  };
}
