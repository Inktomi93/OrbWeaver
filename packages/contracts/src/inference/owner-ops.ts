// Explicit funder authority for runtime resolution; no credential or server service bag.

import type { UserConnectionId } from "@orb/kit/ids";
import type { Principal } from "#identity";
import type { BindingActor, CapabilityTarget } from "./connection-ref.ts";
import type { Task } from "./tasks.ts";

/** How far a facts read reaches a server: `held` only the facts already held, in memory or in the persisted snapshot,
 *  and nothing is dialed (a read-only question asked before the user commits, such as the change preview: a host
 *  that does not answer must not hold it); `list` the model list and the reads that load no model, never a
 *  per-model probe (the add flow asks what a server states about a model it was just given, and a probe could load
 *  or wake that model); `full` every warm a turn runs. A fact never persisted degrades to the stated and curated
 *  facts on a `held` read. */
export const FACTS_REACHES = ["held", "list", "full"] as const;
export type FactsReach = (typeof FACTS_REACHES)[number];

/** `resolve` / `availability` — the runtime's fold for ONE task under the caller (the funder), optionally in the
 *  context of an actor (a rule, a plugin grant) or against an explicit row, reaching the server as far as `reach`. */
export type ResolveTaskParams = {
  readonly principal: Principal;
  readonly task: Task;
  readonly reach: FactsReach;
} & (
  | { readonly actor?: BindingActor | undefined; readonly connectionId?: undefined }
  | { readonly actor?: undefined; readonly connectionId: UserConnectionId }
);

/** `resolveChatCapability` — one of the caller's OWN connections as the chat funnel sees it, credential-free
 *  (the params panel, the rpg lite gate, the Connections pane's readout). Absent `target` is the chat role. */
export interface ResolveChatCapabilityParams {
  readonly principal: Principal;
  readonly target?: CapabilityTarget | undefined;
}
