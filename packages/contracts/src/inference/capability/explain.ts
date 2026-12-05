// The resolver's OWN record for one connection task (`resolveExplain`): the final capability, the route the record was
// folded for, and every leaf of the kind's block with every attempt that touched it (`facts.ts`). A consumer renders
// these attempts; it never re-derives a fact from the capability, because a second derivation is how an explanation
// drifts from what a turn sends.

import type { ModelId } from "@orb/kit/ids";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import { TOKEN_COUNT_MECHANISMS } from "@orb/kit/tokens";
import { z } from "zod";
import type { ChatApi } from "../apis.ts";
import { chatApiSchema } from "../apis.ts";
import { modelIdSchema } from "../model-schema.ts";
import type { RouteKey } from "../route-key.ts";
import { routeKeySchema } from "../route-key.ts";
import type { Task } from "../tasks.ts";
import { taskSchema } from "../tasks.ts";
import type { Capability } from "./capability.ts";
import { capabilitySchema } from "./capability.ts";
import type { CapabilityFacts } from "./facts.ts";
import { capabilityFactsSchema } from "./facts.ts";

/** What `resolveExplain` (and the connection page's read-only block) hands back: the task it answered for, the row's
 *  model and api, the same final capability a resolve returns, the route it was folded for and its facts. */
export interface CapabilityExplanation {
  readonly task: Task;
  readonly model: ModelId;
  readonly api: ChatApi | null;
  readonly capability: Capability;
  /** How a token count on THIS route is produced: `endpoint` when it answers a tokenize endpoint, `quad-chars` when
   *  the number is the advisory floor. Named here because the fit's numbers are otherwise indistinguishable — a
   *  guessed length and a measured one read the same in every surface that shows a total. */
  readonly countMechanism: TokenCountMechanism;
  readonly route: RouteKey;
  readonly facts: CapabilityFacts;
}

export const capabilityExplanationSchema = z.strictObject({
  task: taskSchema,
  model: modelIdSchema,
  api: chatApiSchema.nullable(),
  capability: capabilitySchema,
  countMechanism: z.enum(TOKEN_COUNT_MECHANISMS),
  route: routeKeySchema,
  facts: capabilityFactsSchema,
}) satisfies z.ZodType<CapabilityExplanation>;
