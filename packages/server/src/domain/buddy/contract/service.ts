// domain/buddy/contract/service — the typed surface. The buddy is a companion each user may hatch; its principal is
// a D60 agent `users` row owned by that user. Sessions owns the `users` table, so the mint, the find and the enabled
// read arrive as injected ops; the agent gate is admin's `canAgent`, injected like `can`.

import type { CanAgent, ResolveUserEnabled } from "@orb/contracts/identity";
import type { DeleteAgentPrincipalOp, FindAgentPrincipalOp, LoadUserByIdOp, ProvisionAgentPrincipalOp } from "@orb/contracts/session";
import type { GetEffectiveConfigOp } from "@orb/contracts/settings";
import type { BuddyDb, Db } from "@orb/db";
import type { BuddyDatabaseHandle, DbAssemblyInput } from "@orb/db/wiring";
import type { IdSource } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { WorkbenchRunResult } from "@orb/workbench";
import type { ProcessPluginHost } from "#infra/plugin-host";
import type {
  BuddySessionParams,
  DeleteBuddyParams,
  HatchBuddyParams,
  ListBuddySessionsParams,
  RunBuddyWorkbenchParams,
  SetBuddyGrantsParams,
  StartBuddySessionParams,
} from "./params.ts";
import type { BuddySession } from "./workspace.ts";

/** The DI bundle the verbs close over, wired at the composition root. */
export interface BuddyContext {
  readonly db: Db;
  /** The buddy database (D363): workspace content, keyed by the buddy's user and its agent principal. */
  readonly buddyDb: BuddyDb;
  readonly now: Clock;
  readonly idSource: Pick<IdSource, "typeId">;
  /** The instance switch lives here (`EffectiveAppConfig.buddyEnabled`), read fresh per call. */
  readonly getEffectiveConfig: GetEffectiveConfigOp;
  readonly provisionAgentPrincipal: ProvisionAgentPrincipalOp;
  readonly findAgentPrincipal: FindAgentPrincipalOp;
  readonly deleteAgentPrincipal: DeleteAgentPrincipalOp;
  /** The orphan sweep's existence read: `null` for a user row that is gone. */
  readonly loadUserById: LoadUserByIdOp;
  /** Reads `users.enabled` for the agent row and for its owner. */
  readonly resolveUserEnabled: ResolveUserEnabled;
  readonly canAgent: CanAgent;
  /** The plugin host's guest-script run: no grants, no chat and no host bridge. */
  readonly runScript: ProcessPluginHost["runScript"];
}

/** The composition root's input: both databases arrive as wiring handles. */
export type BuddyAssemblyInput = Omit<DbAssemblyInput<BuddyContext>, "buddyDb"> & { readonly buddyDb: BuddyDatabaseHandle };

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
  /** Delete the caller's buddy: its agent principal and grants, then its workspace. Works while the switch is off, so a
   *  user can always remove what the buddy holds. A caller with no buddy is a no-op. */
  readonly delete: (params: DeleteBuddyParams) => Promise<void>;
  /** Start an empty session: a branch on a fresh empty root snapshot.
   *  @throws a `DomainConflictError` when another of the caller's sessions has the name. */
  readonly startSession: (params: StartBuddySessionParams) => Promise<BuddySession>;
  readonly listSessions: (params: ListBuddySessionsParams) => Promise<readonly BuddySession[]>;
  /** @throws a `DomainNotFoundError` for a session that is not the caller's. */
  readonly deleteSession: (params: BuddySessionParams) => Promise<void>;
  /** Remove buddy-database rows whose user or agent principal no longer exists in the main database. Boot runs it.
   *  @returns how many (owner, agent) pairs it purged. */
  readonly sweepOrphans: () => Promise<number>;
}
