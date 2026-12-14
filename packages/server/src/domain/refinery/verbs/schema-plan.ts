import { canFund } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { Resolved, WordedIntentOp } from "@orb/inference";
import { generationReadOf, NoConnectionError, resolveChat, sideGenAsk, structuredFitFor, turnRouteOf } from "@orb/inference";
import type { ResolveStructuredBinding, SchemaPlanDeps, StructuredBindingDeps } from "../contract/planning.ts";
import type { RefineryContext } from "../contract/service.ts";
import { schemaPlanReasonOf } from "../substrate/schema-plan.ts";

/** The owner's bound `structured` row as the resolver folds it, before the background-work check. It reads only the
 *  server facts already cached: the editor asks on every settled draft, and a dead endpoint must not be dialed each time. */
export function createResolveStructuredBinding(deps: StructuredBindingDeps): ResolveStructuredBinding {
  return async (ownerId, signal) => {
    try {
      return (await deps.resolve({ task: "structured", principal: await deps.principalOf(ownerId), reach: "held", signal })).resolved;
    } catch (error) {
      if (error instanceof NoConnectionError) {
        return null;
      }
      throw error;
    }
  };
}

const SCHEMA_PREVIEW_NAME = "refinery_schema_preview";

// The plan of a refinery item with `format` on the route it goes out on, which the schema and the preset can move off the
// connection's first route. A non-generation row has no route to ask, and its fit fails as no vehicle.
async function previewFit(
  wordedIntent: WordedIntentOp,
  connection: Resolved<"structured">,
  preset: UserIntent,
  format: ResponseFormat,
): Promise<ReturnType<typeof structuredFitFor>> {
  // A refinery pass states no speaker names.
  const ask = await sideGenAsk(wordedIntent, connection, { intent: preset, names: null, structured: { format } });
  const { params } = ask;
  const route = connection.capability.kind === "generation" ? turnRouteOf(ask).connection : connection;
  // The preview composes under the posture a structured side-gen turn takes, so a preset that turns reasoning off
  // previews the carriers a reasoning-off turn may use.
  const reasoningOff =
    route.capability.kind === "generation" && resolveChat(params, generationReadOf(route), { posture: "side-gen", route }).reasoning.offChosen === true;
  return structuredFitFor(route, format, reasoningOff);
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
    const preview = await previewFit(deps.wordedIntent, connection, (await deps.resolveUtilityPresetParams(ownerId)) ?? {}, {
      name: SCHEMA_PREVIEW_NAME,
      schema,
    });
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
