// The step every hosted chat wire takes once its reply is folded into a result: the durable observer sees the result
// before anything reshapes it, the refusal events the wire read and the rate-limit canary join its events, the structured
// plan folds the reply, and the snapshot is logged. One home, so a wire cannot read the rate-limit headers into its result
// and then skip the canary (the Google runner did).

import type { InferenceTurnId } from "@orb/kit/ids";
import type { ChatEvent, ChatRequest, ChatResult, RateLimitSnapshot } from "#contract";
import type { ProviderLogger } from "#src/contract/http.ts";
import type { StructuredPlan } from "#src/contract/structured.ts";
import { structuredChatResult } from "#src/plan/reply.ts";
import { observeChatResult } from "./generation-observation.ts";
import { rateLimitCanaryEvent } from "./rate-limit-headers.ts";

export interface FinishedTurnArgs<R extends ChatResult> {
  readonly req: ChatRequest;
  /** The result the wire folded from its drain, before any refusal event or structured reshaping. */
  readonly folded: R;
  readonly structured: StructuredPlan;
  /** The events the wire read off its own reply (a vendor's refusal), beside the canary. */
  readonly refusals: readonly ChatEvent[];
  readonly rateLimit: RateLimitSnapshot | null;
  readonly finishedAt: number;
  readonly log: ProviderLogger;
  readonly turnId: InferenceTurnId;
}

/** The turn the caller receives: observed whole, its events extended, its reply folded against the structured plan. */
export async function finishedTurn<R extends ChatResult>(args: FinishedTurnArgs<R>): Promise<R> {
  const { folded, rateLimit } = args;
  await observeChatResult(args.req, folded);
  const canary = rateLimitCanaryEvent(rateLimit, args.finishedAt);
  const extra = canary === null ? args.refusals : [...args.refusals, canary];
  const turn = structuredChatResult(extra.length === 0 ? folded : { ...folded, events: [...folded.events, ...extra] }, args.structured);
  if (rateLimit !== null) {
    args.log.rateLimit(args.turnId, rateLimit);
  }
  return turn;
}
