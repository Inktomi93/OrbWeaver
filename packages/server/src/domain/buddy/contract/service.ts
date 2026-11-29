// domain/buddy/contract/service — the typed surface. The buddy is a companion each user may hatch; its principal is
// a D60 agent `users` row owned by that user. Sessions owns the `users` table, so the mint, the find and the enabled
// read arrive as injected ops; the agent gate is admin's `canAgent`, injected like `can`.

import type { CanAgent, ResolveUserEnabled } from "@orb/contracts/identity";
import type { FindAgentPrincipalOp, ProvisionAgentPrincipalOp } from "@orb/contracts/session";
import type { GetEffectiveConfigOp } from "@orb/contracts/settings";
import type { Db } from "@orb/db";
import type { Clock } from "@orb/kit/time";
import type { WorkbenchRunResult } from "@orb/workbench";
import type { ProcessPluginHost } from "#infra/plugin-host";
import type { HatchBuddyParams, RunBuddyWorkbenchParams, SetBuddyGrantsParams } from "./params.ts";

/** The DI bundle the verbs close over, wired at the composition root. */
export interface BuddyContext {
  readonly db: Db;
  readonly now: Clock;
  /** The instance switch lives here (`EffectiveAppConfig.buddyEnabled`), read fresh per call. */
  readonly getEffectiveConfig: GetEffectiveConfigOp;
  readonly provisionAgentPrincipal: ProvisionAgentPrincipalOp;
  readonly findAgentPrincipal: FindAgentPrincipalOp;
  /** Reads `users.enabled` for the agent row and for its owner. */
  readonly resolveUserEnabled: ResolveUserEnabled;
  readonly canAgent: CanAgent;
  /** The plugin host's guest-script run: no grants, no chat and no host bridge. */
  readonly runScript: ProcessPluginHost["runScript"];
}

export interface BuddyService {
  /** Opt the caller in: mint their buddy's agent principal, or keep the one they have. The caller is the only
   *  target, so no user reaches another user's buddy through this verb.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` while the instance switch is off; nothing is written. */
  readonly hatch: (params: HatchBuddyParams) => Promise<void>;
  /** Replace the actions the caller approves for their buddy (D60: the user approves its grants and may change them).
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` while the switch is off, or `notHatched`. */
  readonly setGrants: (params: SetBuddyGrantsParams) => Promise<void>;
  /** Run one bash script in the workbench for the caller's buddy. Each host command it reaches asks `canAgent` over a
   *  standing read fresh at that moment, so a switch turned off mid-run refuses the next command.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` or `notHatched` before any Worker starts. */
  readonly runWorkbench: (params: RunBuddyWorkbenchParams) => Promise<WorkbenchRunResult>;
}
