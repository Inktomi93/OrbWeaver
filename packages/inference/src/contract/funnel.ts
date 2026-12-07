import type { ResolvedRouteFeatures } from "@orb/contracts/inference";
import type { ChatPosture } from "./side-gen.ts";

/** The route facts the output sizing reads. The reasoning channel is optional: a caller that names none sizes for a route
 *  whose wire spells every effort level. */
export interface OutputRoute {
  readonly features: Pick<ResolvedRouteFeatures, "thinkingBudgetAddsToCap" | "outputCapRequired"> & Partial<Pick<ResolvedRouteFeatures, "reasoningChannel">>;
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
