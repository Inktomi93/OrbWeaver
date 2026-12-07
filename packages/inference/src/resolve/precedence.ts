// The §7.1 fold over `connection_bindings` for a turn funded by `funder` in the context of actor `actor`:
//   binding(actor, slot) → binding(funder, slot) → none, where the slot is the task's own binding, or the task it rides
//   when the task is not routable (`bindingTaskOf`)
// One indexed lookup per hop, no JSON parse. `scope: "owner"` tasks (the vector space) ignore the actor ref —
// an owner has ONE space. A binding whose connection was deleted reads as `no-connection` (SET NULL), never a
// dangling id. There is NO born default (D142 retired, F2/F16): the fold ends at the funder's own rows.

import type { BindingActor, BindingActorKey, RoutableTask, Task } from "@orb/contracts/inference";
import { bindingTaskOf, TASK_DEFS } from "@orb/contracts/inference";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import type { BindingStore } from "../contract/runtime.ts";

type Hop = BindingActorKey & { readonly task: RoutableTask };

function actorHops(actor: BindingActor | undefined, task: RoutableTask): readonly Hop[] {
  if (actor === undefined) {
    return [];
  }
  const key: BindingActorKey =
    actor.kind === "automation-rule" ? { actorKind: actor.kind, actorId: actor.ruleId } : { actorKind: actor.kind, actorId: actor.pluginId };
  return [{ ...key, task }];
}

export async function foldBindings(
  bindings: BindingStore,
  args: { readonly task: Task; readonly funder: UserId; readonly actor?: BindingActor | undefined },
): Promise<UserConnectionId | null> {
  const task = bindingTaskOf(args.task);
  const scopeOwner = TASK_DEFS[args.task].scope === "owner";
  const hops: readonly Hop[] = [...(scopeOwner ? [] : actorHops(args.actor, task)), { actorKind: "user", actorId: args.funder, task }];
  for (const hop of hops) {
    const row = await bindings.lookup(hop);
    if (row !== null && row.connectionId !== null) {
      return row.connectionId;
    }
  }
  return null;
}
