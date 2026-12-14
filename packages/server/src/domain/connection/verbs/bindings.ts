// verbs: listBindings · setBinding · useForEverything · releaseBuddyRole · judgeBuddyModel — the `connection_bindings` WRITER. The rule a CHECK
// cannot express ("a binding may only point at a connection its derived owner holds") is enforced HERE: the
// row must be the caller's, and the actor (a rule, a plugin) must be the caller's too. Three more write-time
// refusals the pane surfaces INLINE (§5.3a): a `spend: "background"` task on a row whose `allowBackground` is
// off (`canFund`, F5 — resolve re-checks because the flag can flip after the binding is written), a task
// the row's kind cannot serve (`connectionTasks`), and — for the buddy role alone, whose window sizes every
// familiar step — a model with no window the connection or its server states (a guessed window, `isWindowGuessed`). (§10-4) re-pointing `embed`/`imageEmbed` re-raises
// the purge+reindex trigger. Any embedder width is admitted that the embedder makes; a stated width it does not make
// undoes the write and refuses it. A write that can move the owner's index runs in the owner's write queue.
// The buddy role (D362, D364) belongs only to a user who hatched a buddy while the instance switch is on: before that
// no write, list or use-for-everything touches it, so an unhatched user holds no buddy binding and sees no buddy row.

import type { Principal } from "@orb/contracts/identity";
import type { BindingActorKey, BindingView, ConnectionBinding, RoutableTask, UserConnection } from "@orb/contracts/inference";
import { BUDDY_TASK, CONNECTION_OP_CODES, canFund, ROUTABLE_TASKS, taskDef } from "@orb/contracts/inference";
import { generationReadOf, routesOf } from "@orb/inference";
import { DomainOperationError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import { isWindowGuessed } from "#primitives/inference";
import { ConnectionNotFoundError, EmbedUnreachableError } from "../contract/errors.ts";
import type { BindingActorInput, SetBindingParams } from "../contract/params.ts";

import type { ConnectionContext, ConnectionService } from "../contract/service.ts";
import { deleteBinding, listBindingsForActor, lookupBinding, restoreBindingIf, upsertBinding } from "../persistence/bindings.ts";
import { fetchOwnedConnection } from "../persistence/connections.ts";
import { tasksShownTo } from "../substrate/buddy-role.ts";
import { settleEmbedSpace, VECTOR_TASKS, vectorSpacesOf } from "../substrate/embed-space.ts";
import { everywhereTasks, servableTasks } from "../substrate/kind.ts";
import type { createOwnerWriteQueue } from "../substrate/owner-queue.ts";
import { toResolvedView } from "../substrate/resolved-view.ts";

type OwnerWriteQueue = ReturnType<typeof createOwnerWriteQueue>;

/** The caller's actor, proven: absent ⇒ their own `user` arm; a rule/plugin arm must be theirs. A plugin grant
 *  that `binds` a connection must name a task the plugin routes: an inert grant on any other task would go live
 *  the day a capability starts routing it. Clearing one (`binds` absent) stays open so a stale row can go. */
async function storedActorFor(ctx: ConnectionContext, userId: UserId, actor: BindingActorInput | undefined, binds?: RoutableTask): Promise<BindingActorKey> {
  if (actor === undefined) {
    return { actorKind: "user", actorId: userId };
  }
  if (actor.kind === "automation-rule") {
    if (!(await ctx.ruleOwnedBy(actor.ruleId, userId))) {
      throw new DomainOperationError(CONNECTION_OP_CODES.actorForeign, `rule ${actor.ruleId} is not yours.`);
    }
    return { actorKind: "automation-rule", actorId: actor.ruleId };
  }
  const routed = await ctx.pluginGrantTasksOf(actor.pluginId, userId);
  if (routed === null) {
    throw new DomainOperationError(CONNECTION_OP_CODES.actorForeign, `plugin ${actor.pluginId} is not yours.`);
  }
  if (binds !== undefined && !routed.includes(binds)) {
    throw new DomainOperationError(CONNECTION_OP_CODES.actorTaskUnrouted, `this plugin routes nothing through ${binds}.`);
  }
  return { actorKind: "plugin-grant", actorId: actor.pluginId };
}

/** The buddy role is the caller's own: never a rule's or a plugin's, and only once they hatched a buddy. Clearing it
 *  stays open while the switch or the user's toggle is off, so a user can always drop what the buddy holds. */
async function requireBuddyRole(ctx: ConnectionContext, params: SetBindingParams): Promise<void> {
  if (params.actor !== undefined) {
    throw new DomainOperationError(CONNECTION_OP_CODES.actorTaskUnrouted, `only you hold the ${BUDDY_TASK} role, never a rule or a plugin.`);
  }
  const standing = await ctx.buddyRoleStanding(params.principal.userId);
  if (standing === "not-hatched") {
    throw new DomainOperationError(CONNECTION_OP_CODES.buddyNotHatched, "hatch your familiar before you pick its model.");
  }
  if (standing === "disabled" && params.connectionId !== null) {
    throw new DomainOperationError(CONNECTION_OP_CODES.buddyDisabled, "the familiar is turned off on this server.");
  }
  if (standing === "off" && params.connectionId !== null) {
    throw new DomainOperationError(CONNECTION_OP_CODES.buddyOff, "turn your familiar on before you pick its model.");
  }
}

async function requireServable(ctx: ConnectionContext, row: UserConnection, task: RoutableTask): Promise<void> {
  // Only a vector role can move the owner's index, so only its write waits on the server for the freshest kind.
  const vector = VECTOR_TASKS.includes(task);
  const servable = await servableTasks(ctx, row, { reach: vector ? "full" : "held" });
  if (!servable.includes(task)) {
    // A server that did not answer left the kind unknown; that is the refusal, not a claim about what the model is.
    if (vector && (await servableTasks(ctx, row, { reach: "held", coldAs: taskDef(task).kind })).includes(task)) {
      throw new EmbedUnreachableError();
    }
    // A model that serves a sibling of the same kind fails only on tool calls, the one clause no other routable role states.
    const def = taskDef(task);
    if (def.requires?.tools === true && servable.some((served) => taskDef(served).kind === def.kind)) {
      throw new DomainOperationError(
        CONNECTION_OP_CODES.taskUnservable,
        `${task} needs a model that makes tool calls, and the model on "${row.label}" doesn't.`,
      );
    }
    throw new DomainOperationError(CONNECTION_OP_CODES.taskUnservable, `"${row.label}" cannot serve ${task}.`);
  }
  if (!canFund(row, task)) {
    throw new DomainOperationError(CONNECTION_OP_CODES.backgroundRefused, `${task} runs unattended; allow background work on "${row.label}" first.`);
  }
}

function createListBindings(ctx: ConnectionContext): ConnectionService["listBindings"] {
  return async (params): Promise<readonly BindingView[]> => {
    const actor = await storedActorFor(ctx, params.principal.userId, params.actor);
    const rows = await listBindingsForActor(ctx.db, actor);
    const byTask = new Map<RoutableTask, ConnectionBinding>(rows.map((row): [RoutableTask, ConnectionBinding] => [row.task, row]));
    // A rule or a plugin never holds the buddy role, so only the caller's own list can show it.
    const tasks = actor.actorKind === "user" ? await tasksShownTo(ctx, actor.actorId, ROUTABLE_TASKS) : ROUTABLE_TASKS.filter((task) => task !== BUDDY_TASK);
    const views: BindingView[] = [];
    for (const task of tasks) {
      views.push(await bindingReadout(ctx, params, task, byTask.get(task) ?? null));
    }
    return views;
  };
}

/** What a task resolves TO right now for this actor — the pane's persisted-resolve readout (§5.3a): the
 *  resolved view, or the availability cause when the fold refuses. It reads the server facts already held and dials
 *  nothing: a list that draws on render must not reach a provider, or load a local model, for a row the user only
 *  looked at. A row never warmed reads its stated and curated facts until a turn or an explicit read warms it. */
async function bindingReadout(
  ctx: ConnectionContext,
  params: Parameters<ConnectionService["listBindings"]>[0],
  task: RoutableTask,
  binding: ConnectionBinding | null,
): Promise<BindingView> {
  const args = {
    task,
    principal: params.principal,
    signal: params.signal,
    reach: "held" as const,
    ...(params.actor !== undefined ? { actor: params.actor } : {}),
  };
  // a resolve REFUSAL is the readout's other arm — the availability
  // read names the cause the pane renders; nothing is swallowed. Ends if a non-refusal error class needs to surface.
  try {
    const outcome = await ctx.runtime.resolve(args);
    // A row the binding was made on before its list said what the model is (an image model bound to Chat) resolves
    // with an unmet verdict; a turn refuses it, so the readout says so rather than reading it as running.
    if (!outcome.resolved.requirement.ok) {
      return { task, binding, resolved: null, unavailableCause: "requirement-unmet", unmet: outcome.resolved.requirement.missing };
    }
    // A resolved row can still be unable to serve: its in-process model failed its latest load.
    const loaded = ctx.runtime.loadVerdict(outcome.resolved);
    if (!loaded.available) {
      return { task, binding, resolved: null, unavailableCause: loaded.cause, unmet: [] };
    }
    return { task, binding, resolved: toResolvedView(outcome.resolved), unavailableCause: null, unmet: [] };
  } catch {
    const availability = await ctx.runtime.availability(args);
    return { task, binding, resolved: null, unavailableCause: availability.available ? null : availability.cause, unmet: [] };
  }
}

function createSetBinding(ctx: ConnectionContext, ownerWrites: OwnerWriteQueue): ConnectionService["setBinding"] {
  return async (params: SetBindingParams): Promise<ConnectionBinding> => {
    const userId = params.principal.userId;
    if (params.task === BUDDY_TASK) {
      await requireBuddyRole(ctx, params);
    }
    const actor = await storedActorFor(ctx, userId, params.actor, params.connectionId === null ? undefined : params.task);
    // Only the user's own vector roles define their index; a rule's or a plugin's binding never moves it.
    if (actor.actorKind !== "user" || !VECTOR_TASKS.includes(params.task)) {
      await requireBindableRow(ctx, params);
      return await writeBinding(ctx, params, actor);
    }
    // The row is read inside the queue: a remove or update of it queued ahead must land before this write judges it.
    return await ownerWrites(userId, async () => writeVectorBinding(ctx, params, actor, await requireBindableRow(ctx, params)));
  };
}

/** The row a binding names, owned by the caller and able to serve the task; `null` for an unbind. */
async function requireBindableRow(ctx: ConnectionContext, params: SetBindingParams): Promise<UserConnection | null> {
  if (params.connectionId === null) {
    return null;
  }
  const row = await fetchOwnedConnection(ctx.db, params.principal.userId, params.connectionId);
  if (row === null) {
    throw new ConnectionNotFoundError(params.connectionId);
  }
  await requireServable(ctx, row, params.task);
  if (params.task === BUDDY_TASK) {
    await requireStatedWindow(ctx, params.principal, row);
  }
  return row;
}

/** The buddy role runs the familiar at the model's window, so a window the resolver only GUESSED sizes every step: the
 *  loop compacts after each read at the fallback and ends `step-limit` having built nothing. The connection states one
 *  (its Context window, in Settings → Connections) or the model's server does; until then the role is refused, naming
 *  the size it would have run at. The read is a `list` read: it asks the server its model list, where a local engine's
 *  own card states the window it runs, and runs no per-model probe, so a write never loads or wakes the model it
 *  judges — and behind a proxy every model-server dial waits on the proxy reporting the model loaded. A lane that
 *  card leaves out, because the engine has not loaded it, is read from the engine's own lane list, which states it
 *  without starting anything; a lane no source states keeps the refusal. */
async function requireStatedWindow(ctx: ConnectionContext, principal: Principal, row: UserConnection): Promise<void> {
  const { resolved } = await ctx.runtime.resolve({
    principal,
    task: BUDDY_TASK,
    connectionId: row.id,
    signal: new AbortController().signal,
    reach: "list",
  });
  // A kind the role cannot drive is `requireServable`'s refusal, said in its own words.
  if (resolved.capability.kind !== "generation") {
    return;
  }
  // The familiar's turn goes out on the route its preset and tools choose, which a binding write does not read, so
  // every offered route it may be sent on must state its window. A route that sends the window still runs a guess
  // when nobody stated it, so the role is refused there too.
  const read = routesOf(resolved)
    .map((route) => generationReadOf(route))
    .find(isWindowGuessed);
  if (read === undefined) {
    return;
  }
  const { window } = read.generation.context;
  throw new DomainOperationError(
    CONNECTION_OP_CODES.windowGuessed,
    `"${row.label}" states no context window: its server reports none and the connection sets none, so the familiar would run on a guessed ${String(window)} tokens and compact after every read. Set that connection's Context window in Settings → Connections; the picker has no field for it. Or pick a model whose server states one.`,
  );
}

/** A vector role's write: it may move the owner's embed space, so it settles before the next same-owner write runs. */
async function writeVectorBinding(
  ctx: ConnectionContext,
  params: SetBindingParams,
  actor: BindingActorKey,
  row: UserConnection | null,
): Promise<ConnectionBinding> {
  const before = await vectorSpacesOf(ctx, params.principal);
  // The row as it stood, or null when this write creates it: an undo then removes the row, never leaves a chosen none.
  const prior = await lookupBinding(ctx.db, actor, params.task);
  return await writeBinding(ctx, params, actor, async () => {
    try {
      await settleEmbedSpace(ctx, {
        ownerId: params.principal.userId,
        before,
        after: await vectorSpacesOf(ctx, params.principal),
        undo: async () => {
          await restoreBindingIf(ctx.db, { actor, task: params.task, from: params.connectionId, to: prior });
        },
      });
    } catch (error) {
      // The refused embedder's server was asked for its facts and may have failed; a retry once it is up must ask again.
      if (row !== null) {
        await ctx.runtime.catalogs.invalidateEndpoint(row);
      }
      throw error;
    }
  });
}

async function writeBinding(
  ctx: ConnectionContext,
  params: SetBindingParams,
  actor: BindingActorKey,
  settle: () => Promise<void> = () => Promise.resolve(),
): Promise<ConnectionBinding> {
  const userId = params.principal.userId;
  const written = await upsertBinding(ctx.db, { id: ctx.newBindingId(), actor, task: params.task, connectionId: params.connectionId });
  await settle();
  await ctx.audit(
    {
      actorUserId: userId,
      action: "connection.bind",
      entityType: "connection",
      entityId: params.connectionId,
      metadata: { task: params.task, actorKind: actor.actorKind },
    },
    ctx.now(),
  );
  ctx.emitUserEvent(userId, { type: "connectionsChanged" });
  return written;
}

function createUseForEverything(ctx: ConnectionContext, ownerWrites: OwnerWriteQueue): ConnectionService["useForEverything"] {
  return async (params): Promise<readonly ConnectionBinding[]> => {
    const userId = params.principal.userId;
    // The row is read inside the queue: a remove or update of it queued ahead must land before this write judges it.
    return await ownerWrites(userId, async () => {
      const row = await fetchOwnedConnection(ctx.db, userId, params.connectionId);
      if (row === null) {
        throw new ConnectionNotFoundError(params.connectionId);
      }
      return await bindEverywhere(ctx, params.principal, row);
    });
  };
}

/** Bind every task the row can serve. It may move the owner's embed space, so it settles before the next write. */
async function bindEverywhere(ctx: ConnectionContext, principal: Principal, row: UserConnection): Promise<readonly ConnectionBinding[]> {
  const userId = principal.userId;
  const tasks = await tasksShownTo(ctx, userId, await everywhereTasks(ctx, row, { reach: "full" }));
  const actor: BindingActorKey = { actorKind: "user", actorId: userId };
  const before = tasks.some((task) => VECTOR_TASKS.includes(task)) ? await vectorSpacesOf(ctx, principal) : null;
  const priors = new Map<RoutableTask, ConnectionBinding | null>();
  for (const task of tasks) {
    priors.set(task, await lookupBinding(ctx.db, actor, task));
  }
  const written: ConnectionBinding[] = [];
  for (const task of tasks) {
    written.push(await upsertBinding(ctx.db, { id: ctx.newBindingId(), actor, task, connectionId: row.id }));
  }
  if (before !== null) {
    await settleEmbedSpace(ctx, {
      ownerId: userId,
      before,
      after: await vectorSpacesOf(ctx, principal),
      undo: async () => {
        for (const [task, prior] of priors) {
          await restoreBindingIf(ctx.db, { actor, task, from: row.id, to: prior });
        }
      },
    });
  }
  await ctx.audit(
    { actorUserId: userId, action: "connection.bindAll", entityType: "connection", entityId: row.id, metadata: { tasks: [...tasks] } },
    ctx.now(),
  );
  ctx.emitUserEvent(userId, { type: "connectionsChanged" });
  return written;
}

/** The binding slice of `ConnectionService` this grouped file owns. */
type BindingVerbs = Pick<ConnectionService, "listBindings" | "setBinding" | "useForEverything" | "releaseBuddyRole" | "judgeBuddyModel">;

/** The `connection_bindings` verb bundle (one factory named for the file). */
export function createBindings(ctx: ConnectionContext, ownerWrites: OwnerWriteQueue): BindingVerbs {
  return {
    listBindings: createListBindings(ctx),
    setBinding: createSetBinding(ctx, ownerWrites),
    useForEverything: createUseForEverything(ctx, ownerWrites),
    releaseBuddyRole: async (userId): Promise<void> => {
      await deleteBinding(ctx.db, { actorKind: "user", actorId: userId }, BUDDY_TASK);
      ctx.emitUserEvent(userId, { type: "connectionsChanged" });
    },
    // The binding write's own row judge, so the hatch and the bind refuse a model for one reason, in one wording.
    judgeBuddyModel: async (principal, connectionId): Promise<void> => {
      await requireBindableRow(ctx, { principal, task: BUDDY_TASK, connectionId });
    },
  };
}
