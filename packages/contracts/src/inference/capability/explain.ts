// The resolver's OWN record for one connection task (`resolveExplain`): the final capability, the route the record was
// folded for, and every leaf of the kind's block with every attempt that touched it (`facts.ts`). A consumer renders
// these attempts; it never re-derives a fact from the capability, because a second derivation is how an explanation
// drifts from what a turn sends.

import type { ModelId } from "@orb/kit/ids";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import { TOKEN_COUNT_MECHANISMS } from "@orb/kit/tokens";
import { z } from "zod";
import { modelIdSchema } from "../model-schema.ts";
import type { RouteKey } from "../route-key.ts";
import { routeKeySchema } from "../route-key.ts";
import type { UnmeasuredCause } from "../tokenize.ts";
import { UNMEASURED_CAUSES } from "../tokenize.ts";
import type { Capability } from "./capability.ts";
import { capabilitySchema } from "./capability.ts";
import type { CapabilityFacts } from "./facts.ts";
import { capabilityFactsSchema } from "./facts.ts";

/** What `resolveExplain` (and the connection page's read-only block) hands back for the task the caller asked: the
 *  row's model, the same final capability a resolve returns, the route it was folded for (its api among the route's
 *  members) and its facts. */
export interface CapabilityExplanation {
  readonly model: ModelId;
  readonly capability: Capability;
  /** How a token count on THIS route is produced: `endpoint` when it answers a tokenize endpoint, `quad-chars` when
   *  the number is the advisory floor. Named here because the fit's numbers are otherwise indistinguishable — a
   *  guessed length and a measured one read the same in every surface that shows a total. */
  readonly countMechanism: TokenCountMechanism;
  /** Why the count is an estimate: every fact the route lacks that a tokenizer needs. Empty when the count is measured. */
  readonly unmeasured: readonly UnmeasuredCause[];
  readonly route: RouteKey;
  readonly facts: CapabilityFacts;
}

export const capabilityExplanationSchema: z.ZodType<CapabilityExplanation> = z.strictObject({
  model: modelIdSchema,
  capability: capabilitySchema,
  countMechanism: z.enum(TOKEN_COUNT_MECHANISMS),
  unmeasured: z.array(z.enum(UNMEASURED_CAUSES)),
  route: routeKeySchema,
  facts: capabilityFactsSchema,
});
