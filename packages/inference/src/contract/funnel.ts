import type { ResolvedRouteFeatures } from "@orb/contracts/inference";
import type { ChatPosture } from "./side-gen.ts";

/** The route facts the output sizing reads. */
export interface OutputRoute {
  readonly features: Pick<ResolvedRouteFeatures, "thinkingBudgetAddsToCap" | "outputCapRequired">;
}

/** What a turn's resolution depends on beyond the intent and the model. */
export interface ResolveChatOptions {
  /** {@link ChatPosture}; absent is a delivered chat turn. */
  readonly posture?: ChatPosture | undefined;
  /** The route the turn rides, whose features say how a reasoning budget and the output cap combine. Required: a caller
   *  that left it out would size the cap as if neither held, which is a wrong cap on a route where one does. */
  readonly route: OutputRoute;
}

export interface EmbedOptions {
  readonly inputType?: "query" | "document" | undefined;
  readonly instruction?: string | undefined;
}
