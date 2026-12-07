// A `ConnectionRef` is a bare branded connection id — NOTHING ELSE. No per-use model override: the model has
// ONE home, `user_connections.model`; "the connection IS the pick". No `{ builtin }` union arm (the
// local-light floor is two SEEDED rows, §7.2). Every actor's refs are `connection_bindings` ROWS keyed
// `(actorKind, actor, task)`; a chat is NOT an actor and neither is an rpg game.

import type { AutomationRuleId, PluginId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { routableTaskSchema } from "./tasks.ts";

export const connectionRefSchema = z.strictObject({ connectionId: typeIdSchema(ID_PREFIX.userConnection) });

/** WHICH connection a capability read describes: a role, resolved through the caller's own bindings as a turn
 *  would, or one of the caller's own connections by id. Absent ⇒ the chat role. */
export const capabilityTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("role"), task: routableTaskSchema }),
  z.strictObject({ kind: z.literal("connection"), connectionId: typeIdSchema(ID_PREFIX.userConnection) }),
]);
export type CapabilityTarget = z.output<typeof capabilityTargetSchema>;

/** The actor kinds a binding row may carry — ALL per-user: `user` (that user's defaults per task — bindings are
 *  where role defaults live), `automation-rule` (the rule's AUTHOR picks a row for it),
 *  `plugin-grant` (the installing user grants the plugin a row per task; a plugin never inherits a user's
 *  defaults silently). An agent principal is a future kind when D60 builds it. */
export const BINDING_ACTOR_KINDS = ["user", "automation-rule", "plugin-grant"] as const;
export type BindingActorKind = (typeof BINDING_ACTOR_KINDS)[number];

/** The id each actor kind carries. A kind with no entry here fails the key type below. */
interface BindingActorIds {
  readonly user: UserId;
  readonly "automation-rule": AutomationRuleId;
  readonly "plugin-grant": PluginId;
}

/** One binding actor as the store keys it: the kind with the id that kind carries, so no arm reads another's id. */
export type BindingActorKey = { [Kind in BindingActorKind]: { readonly actorKind: Kind; readonly actorId: BindingActorIds[Kind] } }[BindingActorKind];

/** The actor a binding belongs to, from the caller's side; absent means the caller's own `user` bindings. */
export const bindingActorSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("automation-rule"), ruleId: typeIdSchema(ID_PREFIX.automationRule) }),
  z.strictObject({ kind: z.literal("plugin-grant"), pluginId: typeIdSchema(ID_PREFIX.plugin) }),
]);
export type BindingActor = z.output<typeof bindingActorSchema>;
