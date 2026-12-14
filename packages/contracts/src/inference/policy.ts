// Derived policy, all of it. What the picker may offer is `providerTasks`; what a row may serve is `connectionTasks`;
// whether a task may spend a row unattended is `canFund`; whether the row's model can do the job is `requirementMet`
// (`capability/reads.ts`). Task support is the row's `serves` data, not a hand table, so the derivation and the data
// cannot disagree.

import type { ConnectionApi } from "./connection.ts";
import { CONNECTION_API_AUTO } from "./connection.ts";
import type { ProviderDef } from "./provider-schema.ts";
import { coherentApis } from "./providers.ts";
import type { Task } from "./tasks.ts";
import { TASK_DEFS } from "./tasks.ts";

/** A foreground task spends any row; a background task spends a row only when its owner said so.
 *  Checked at BOTH sites: the binding slot refuses inline at bind time, and resolve re-checks because the
 *  flag can flip after the binding is written. */
export function canFund(connection: { readonly allowBackground: boolean }, task: Task): boolean {
  return TASK_DEFS[task].spend === "foreground" || connection.allowBackground;
}

/** The write and resolve seams share the provider's admitted protocol set. */
export function connectionApiAllowed(provider: ProviderDef, api: ConnectionApi): boolean {
  return api === CONNECTION_API_AUTO || coherentApis(provider).includes(api);
}
