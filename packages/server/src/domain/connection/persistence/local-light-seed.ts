// The convenience seed creates two ordinary connections; text and image tasks share the encoder.
// Existing bindings, including explicit null choices, are never overwritten.
// A task is bound to a slot row only when the runtime reads that row's model as serving it; the seed never judges a
// model by its provider id or name.

import type { LocalLightSeedSlot, ProviderId, RoutableTask, Task } from "@orb/contracts/inference";
import { builtinProvider, LOCAL_LIGHT_SEED_ROWS, modelIdSchema, taskDef } from "@orb/contracts/inference";
import { connectionBindings, userConnections } from "@orb/db";
import { batchMany, batchStmt } from "@orb/db/query";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import { and, eq, inArray, isNull, ne, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { LocalLightSeedDeps } from "../contract/params.ts";
import type { LocalLightSeedResult } from "../contract/results.ts";
import { fetchOwnedConnection } from "./connections.ts";

function localLightProviderId(): ProviderId {
  const provider = builtinProvider("local-light");
  if (provider === undefined) {
    throw new Error("the local-light connection seed requires its built-in provider registry row");
  }
  return provider.id;
}

const LOCAL_LIGHT_PROVIDER_ID = localLightProviderId();
const SEED_SLOTS: readonly LocalLightSeedSlot[] = LOCAL_LIGHT_SEED_ROWS.map((row) => row.task);
const SEED_BINDINGS = [
  ...LOCAL_LIGHT_SEED_ROWS.map((seed) => ({ task: seed.task, slot: seed.task })),
  { task: "imageEmbed", slot: "embed" },
] satisfies readonly { readonly task: RoutableTask; readonly slot: LocalLightSeedSlot }[];
const SEED_TASKS: readonly RoutableTask[] = SEED_BINDINGS.map((binding) => binding.task);
const taken = alias(userConnections, "seed_slot_taken");

/** Give each empty slot the user's pre-slot seeded row for it: the unslotted local-light row on the seed's model (or an
 *  earlier seed model), under a label the seed gave it, that their binding for the task points at. A row the user
 *  made carries none of those labels and is never adopted. Skipped when the slot is filled or another row holds
 *  today's label. */
async function adoptEarlierSeedRows(deps: LocalLightSeedDeps, ownerId: UserId, now: number): Promise<void> {
  const { db } = deps;
  const adoptions = LOCAL_LIGHT_SEED_ROWS.map((seed) => {
    const boundRow = db
      .select({ id: connectionBindings.connectionId })
      .from(connectionBindings)
      .where(and(eq(connectionBindings.actorKind, "user"), eq(connectionBindings.userId, ownerId), eq(connectionBindings.task, seed.task)));
    // A row seeded under today's label holds that label itself, which must not block its own adoption.
    const slotOrLabelInUse = db
      .select({ id: taken.id })
      .from(taken)
      .where(and(eq(taken.ownerId, ownerId), or(eq(taken.seedSlot, seed.task), and(eq(taken.label, seed.label), ne(taken.id, userConnections.id)))));
    return batchStmt(
      db
        .update(userConnections)
        .set({ seedSlot: seed.task, label: seed.label, updatedAt: now })
        .where(
          and(
            eq(userConnections.ownerId, ownerId),
            eq(userConnections.providerId, LOCAL_LIGHT_PROVIDER_ID),
            // A pre-slot row on an earlier seed model is adopted too; the move below then puts it on today's model.
            inArray(
              userConnections.model,
              [seed.model, ...seed.earlierModels].map((model) => modelIdSchema.parse(model)),
            ),
            inArray(userConnections.label, [seed.label, ...seed.earlierLabels]),
            isNull(userConnections.seedSlot),
            inArray(userConnections.id, boundRow),
            notExists(slotOrLabelInUse),
          ),
        ),
    );
  });
  await db.batch(batchMany(adoptions));
}

/** Move each slot row still on the model the seed last gave it onto today's seed model, when that model is one an
 *  earlier release seeded. Only a slot row moves, and only the seed fills a slot, so a row the user made never moves.
 *  `seed_model` records what the seed gave the row (NULL on rows from before the column, which every earlier release
 *  wrote, when the earlier model was the only built-in choice). Once moved, the row records
 *  today's model, so a later pick of the earlier model (still in the catalog) is the user's own and stays. The binding
 *  points at the row, so a bound role follows it. The row's declared facts for the task described the earlier model
 *  (a 512 window, say), so they are dropped with the move rather than constraining the new one. */
async function moveSeedRowsOffEarlierModels(deps: LocalLightSeedDeps, ownerId: UserId, now: number): Promise<void> {
  const { db } = deps;
  const moves = LOCAL_LIGHT_SEED_ROWS.flatMap((seed) =>
    seed.earlierModels.length === 0
      ? []
      : [
          batchStmt(
            db
              .update(userConnections)
              .set({
                model: modelIdSchema.parse(seed.model),
                seedModel: modelIdSchema.parse(seed.model),
                // The capability block a declared override states facts under is named by the task's model kind.
                declared: sql`json_remove(${userConnections.declared}, ${`$.${taskDef(seed.task).kind}`})`,
                updatedAt: now,
              })
              .where(
                and(
                  eq(userConnections.ownerId, ownerId),
                  eq(userConnections.providerId, LOCAL_LIGHT_PROVIDER_ID),
                  eq(userConnections.seedSlot, seed.task),
                  inArray(
                    userConnections.model,
                    seed.earlierModels.map((model) => modelIdSchema.parse(model)),
                  ),
                  or(isNull(userConnections.seedModel), eq(userConnections.seedModel, userConnections.model)),
                ),
              ),
          ),
        ],
  );
  await db.batch(batchMany(moves));
}

/** The tasks each slot row's model serves, as the runtime reads it from the facts it already holds: a seed runs at every
 *  account mint and boot, so it never dials a server. */
async function servableBySlot(
  deps: LocalLightSeedDeps,
  ownerId: UserId,
  rowBySlot: ReadonlyMap<LocalLightSeedSlot | null, UserConnectionId>,
): Promise<ReadonlyMap<LocalLightSeedSlot, readonly Task[]>> {
  const servable = new Map<LocalLightSeedSlot, readonly Task[]>();
  for (const slot of SEED_SLOTS) {
    const connectionId = rowBySlot.get(slot);
    const connection = connectionId === undefined ? null : await fetchOwnedConnection(deps.db, ownerId, connectionId);
    if (connection !== null) {
      servable.set(slot, await deps.modelTasks(connection, { reach: "held" }));
    }
  }
  return servable;
}

/** Seed ONE user's two local-light rows + bindings. Returns how many connection rows were newly inserted and
 *  which tasks this call newly bound. */
export async function seedLocalLightConnections(input: DbAssemblyInput<LocalLightSeedDeps>, ownerId: UserId): Promise<LocalLightSeedResult> {
  const deps: LocalLightSeedDeps = { ...input, db: databaseForOwner(input.db) };
  const { db } = deps;
  const now = deps.now();
  await adoptEarlierSeedRows(deps, ownerId, now);
  await moveSeedRowsOffEarlierModels(deps, ownerId, now);
  const inserted = await db
    .insert(userConnections)
    .values(
      LOCAL_LIGHT_SEED_ROWS.map((seed) => ({
        id: deps.newConnectionId(),
        ownerId,
        label: seed.label,
        seedSlot: seed.task,
        providerId: LOCAL_LIGHT_PROVIDER_ID,
        credentialId: null,
        baseUrl: null,
        model: modelIdSchema.parse(seed.model),
        seedModel: modelIdSchema.parse(seed.model),
        api: "auto" as const,
        declared: null,
        extras: null,
        transport: null,
        // The seed model is a member of the built-in catalog by construction.
        modelCheck: "listed" as const,
        // The vector tasks are background spend by definition (search indexing runs unattended); the seeded
        // rows are keyless and free, so the flag is on — the picker's explicit switch governs a real key.
        allowBackground: true,
        createdAt: now,
        updatedAt: now,
      })),
    )
    // Untargeted: a filled slot, or a user row already holding today's label, both leave that seed row out.
    .onConflictDoNothing()
    .returning({ id: userConnections.id });
  // The rows by slot — this call's, an adopted one, or an earlier seed's — and the tasks the user already bound.
  const rows = await db
    .select({ id: userConnections.id, seedSlot: userConnections.seedSlot })
    .from(userConnections)
    .where(and(eq(userConnections.ownerId, ownerId), inArray(userConnections.seedSlot, SEED_SLOTS)));
  const bound = await db
    .select({ task: connectionBindings.task })
    .from(connectionBindings)
    .where(and(eq(connectionBindings.actorKind, "user"), eq(connectionBindings.userId, ownerId), inArray(connectionBindings.task, SEED_TASKS)));
  // query-local membership set over the binding rows this query just returned. Ends if it outlives the call.
  const boundTasks = new Set(bound.map((row) => row.task));
  // query-local slot→id index over the row set this query just returned. Ends if it outlives the call.
  const rowBySlot = new Map(rows.map((row) => [row.seedSlot, row.id]));
  const servable = await servableBySlot(deps, ownerId, rowBySlot);
  const missing = SEED_BINDINGS.flatMap((seed) => {
    const connectionId = rowBySlot.get(seed.slot);
    // A slot row the user moved onto another model keeps only the tasks that model serves, so the seed never binds a
    // task the bindings verb would refuse.
    return boundTasks.has(seed.task) || connectionId === undefined || servable.get(seed.slot)?.includes(seed.task) !== true
      ? []
      : [{ id: deps.newBindingId(), actorKind: "user" as const, userId: ownerId, ruleId: null, pluginId: null, task: seed.task, connectionId }];
  });
  const newlyBound =
    missing.length > 0 ? await db.insert(connectionBindings).values(missing).onConflictDoNothing().returning({ task: connectionBindings.task }) : [];
  return { inserted: inserted.length, boundTasks: newlyBound.map((row) => row.task) };
}
