// The token-count plan: how a route's tokens are counted, and why a route that cannot measure falls to the estimate.
// Keyed by `TOKEN_COUNT_MECHANISMS` (`@orb/kit/tokens`), so a new mechanism fails `tsc` until it has an arm here.

import type { PassageCounter, TokenizeApi } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import type { TokenCountMechanism } from "@orb/kit/tokens";

/** Why a route cannot measure its tokens, each a fact the route states or lacks. */
export const UNMEASURED_CAUSES = ["no-tokenize-endpoint", "no-server-url"] as const;
export type UnmeasuredCause = (typeof UNMEASURED_CAUSES)[number];

/** Where a route's tokens are measured: the tokenize spelling and the server that answers it, which behind a model
 *  proxy is the model's own server. */
export interface TokenizeEndpoint {
  readonly api: TokenizeApi;
  readonly serverUrl: string;
  readonly model: ModelId;
}

interface TokenCountArms {
  readonly endpoint: { readonly endpoint: TokenizeEndpoint };
  /** Every cause that holds, so a route lacking two facts names both. */
  readonly "quad-chars": { readonly unmeasured: readonly UnmeasuredCause[] };
}

/** The one count mechanism a route takes, with what that mechanism needs. */
export type TokenCountPlan = { readonly [M in TokenCountMechanism]: { readonly mechanism: M } & TokenCountArms[M] }[TokenCountMechanism];

/** A route's counter with the plan it counts under. */
export type PlannedPassageCounter = TokenCountPlan & PassageCounter<AbortSignal>;

/** The endpoint arm's measurement, injected by the wire that dials the endpoint. */
export type MeasureTokens = (endpoint: TokenizeEndpoint, text: string, signal: AbortSignal) => Promise<number>;
