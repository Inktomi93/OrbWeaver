// The secret-free connection row enriched for the Connections pane and its tRPC output boundary.
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { requirementClauseSchema } from "./capability/index.ts";
import { modelRetirementSchema } from "./catalog.ts";
import { connectionBindingSchema, userConnectionSchema } from "./connection.ts";
import { resolvedConnectionViewSchema, unavailableCauseSchema } from "./resolved.ts";
import { routableTaskSchema, taskSchema } from "./tasks.ts";

// `retirement` is the shutdown the held model list announces for the row's model; absent when none is announced or no list is held.
const connectionViewObjectSchema = userConnectionSchema
  .extend({ providerLabel: z.string(), tasks: z.array(taskSchema).readonly(), retirement: modelRetirementSchema.optional() })
  .strict();
export interface ConnectionView extends z.output<typeof connectionViewObjectSchema> {}
export const connectionViewSchema: z.ZodType<ConnectionView> = connectionViewObjectSchema;

/**
 * One Model-roles row: the actor's binding for a task AND what a turn resolves to against the persisted read.
 * One view per routable task, bound or not; `unavailableCause` is the closed cause union the pane turns into a sentence,
 * and `unmet` names each clause of the task's requirement the bound model misses, empty unless the cause is
 * `requirement-unmet` and the resolve named them.
 */
const bindingViewObjectSchema = z.strictObject({
  task: routableTaskSchema,
  binding: connectionBindingSchema.nullable(),
  resolved: resolvedConnectionViewSchema.nullable(),
  unavailableCause: unavailableCauseSchema.nullable(),
  unmet: z.array(requirementClauseSchema).readonly(),
});
export interface BindingView extends z.output<typeof bindingViewObjectSchema> {}
export const bindingViewSchema: z.ZodType<BindingView> = bindingViewObjectSchema;

/** The actor a binding belongs to, from the caller's side; absent means the caller's own `user` bindings. */
export const bindingActorSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("automation-rule"), ruleId: typeIdSchema(ID_PREFIX.automationRule) }),
  z.strictObject({ kind: z.literal("plugin-grant"), pluginId: typeIdSchema(ID_PREFIX.plugin) }),
]);
export const listBindingsInputSchema = z.strictObject({ actor: bindingActorSchema.optional() }).optional();
