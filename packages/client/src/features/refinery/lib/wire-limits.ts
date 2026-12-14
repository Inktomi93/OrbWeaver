import type { WireSchemaCheck, WireSchemaLimits, WireSchemaMode } from "@orb/contracts/inference";
import { countWireSchemas, scrubViolations, scrubWireSchema, WIRE_SUBSETS } from "@orb/contracts/inference";

/** The mode a check uses with no connection in hand: the hosted grammar, which names what a hosted wire strips and
 *  refuses nothing, so a schema that passes it can still be refused by one vendor's own mode. */
export const HOSTED_COMMON_MODE = "hosted-common" satisfies WireSchemaMode;

/** Does one request's grammar-compiled schemas, scrubbed for `mode`, carry only what the mode expresses and fit
 *  `limits`? The planner's check, and the one a preflight runs over a connection's target. */
export function checkWireSchema(schemas: readonly Record<string, unknown>[], mode: WireSchemaMode, limits: WireSchemaLimits | undefined): WireSchemaCheck {
  const reshapes = WIRE_SUBSETS[mode].requireAllAsNullable;
  const scrubs = schemas.map((schema) => scrubWireSchema(schema, mode));
  const violations = [
    ...scrubs.flatMap((scrub) => scrubViolations(scrub, mode, reshapes)),
    ...countWireSchemas(
      scrubs.map((scrub) => scrub.schema),
      { mode, limits, strictTools: 0 },
    ),
  ];
  return { violations, wire: scrubs.map((scrub) => scrub.schema) };
}
