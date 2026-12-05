import { canFund } from "@orb/contracts/inference";
import { schemaPlanReasonOf } from "@orb/contracts/refinery";
import { NoConnectionError, resolveChat, structuredFitFor } from "@orb/inference";
import type { ResolveStructuredBinding, SchemaPlanDeps, StructuredBindingDeps } from "../contract/planning.ts";
import type { RefineryContext } from "../contract/service.ts";

/** The owner's bound `structured` row as the resolver folds it, before the background-work check. It reads only the
 *  server facts already cached: the editor asks on every settled draft, and a dead endpoint must not be dialed each time. */
export function createResolveStructuredBinding(deps: StructuredBindingDeps): ResolveStructuredBinding {
  return async (ownerId, signal) => {
    try {
      return (await deps.resolve({ task: "structured", principal: await deps.principalOf(ownerId), cachedFacts: true, signal })).resolved;
    } catch (error) {
      if (error instanceof NoConnectionError) {
        return null;
      }
      throw error;
    }
  };
}

/** The refinery editor's plan preview: every refinery pass is `structured` background work on the owner's own
 *  binding, so that connection's consent and its plan for the projected draft are the answer. */
export function createPlanSchema(deps: SchemaPlanDeps): RefineryContext["planSchema"] {
  return async (ownerId, schema, signal) => {
    const connection = await deps.resolveStructuredBinding(ownerId, signal);
    if (connection === null) {
      return { outcome: "unbound" };
    }
    if (!canFund(connection, "structured")) {
      return { outcome: "background-refused", model: connection.model };
    }
    const params = await deps.resolveUtilityPresetParams(ownerId);
    // The preview composes under the posture a structured side-gen turn takes, so a preset that turns reasoning off
    // previews the carriers a reasoning-off turn may use.
    const generation = connection.capability.kind === "generation" ? connection.capability.generation : undefined;
    const reasoningOff =
      generation !== undefined && resolveChat(params ?? {}, generation, { posture: "side-gen", wire: connection.wire }).reasoning.offChosen === true;
    const preview = structuredFitFor(connection, { name: "refinery_schema_preview", schema }, reasoningOff);
    if (preview.ok) {
      return { outcome: "sends", model: connection.model, carrier: preview.native ? "native" : "tool" };
    }
    // No vehicle is a fact about the model, not the schema, so the author is not sent to rewrite the shape.
    if (preview.violations.some((violation) => violation.kind === "no-vehicle")) {
      return { outcome: "no-structured", model: connection.model };
    }
    return { outcome: "refused", model: connection.model, reasons: preview.violations.map(schemaPlanReasonOf) };
  };
}
