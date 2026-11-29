// domain/buddy/contract/service — the typed surface. The buddy is a companion each user may hatch; its principal is
// a D60 agent `users` row owned by that user. Sessions owns the `users` table, so the mint, the find and the enabled
// read arrive as injected ops; the agent gate is admin's `canAgent`, injected like `can`.

import type { CanAgent, Principal, ResolveUserEnabled } from "@orb/contracts/identity";
import type { ReleaseBuddyRoleOp } from "@orb/contracts/inference";
import type { PluginView } from "@orb/contracts/plugin";
import type { DeleteAgentPrincipalOp, FindAgentPrincipalOp, LoadUserByIdOp, ProvisionAgentPrincipalOp } from "@orb/contracts/session";
import type { GetEffectiveConfigOp } from "@orb/contracts/settings";
import type { BuddyDb, Db } from "@orb/db";
import type { BuddyDatabaseHandle, DbAssemblyInput } from "@orb/db/wiring";
import type { IdSource, PluginId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { WorkbenchMounts, WorkbenchRunResult } from "@orb/workbench";
import type { ProcessPluginHost } from "#infra/plugin-host";
import type { BuddyUpstreamMerge } from "./fork.ts";
import type {
  BuddySessionParams,
  DeleteBuddyParams,
  ForkBuddyPluginParams,
  HatchBuddyParams,
  ListBuddySessionsParams,
  MergeBuddyUpstreamParams,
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
  /** Drop the owner's buddy connection role binding. The connection domain owns `connection_bindings`. */
  readonly releaseBuddyRole: ReleaseBuddyRoleOp;
  /** The orphan sweep's existence read: `null` for a user row that is gone. */
  readonly loadUserById: LoadUserByIdOp;
  /** Reads `users.enabled` for the agent row and for its owner. */
  readonly resolveUserEnabled: ResolveUserEnabled;
  readonly canAgent: CanAgent;
  /** The plugin host's guest-script run: no grants, no chat and no host bridge. */
  readonly runScript: ProcessPluginHost["runScript"];
  /** One of the caller's installs: its slug, version and stored bundle entries. The plugin domain's owner-scoped read,
   *  so another user's id throws its leak-free NOT_FOUND. */
  readonly readPluginBundle: (
    caller: Principal,
    pluginId: PluginId,
  ) => Promise<{
    readonly slug: string;
    readonly version: string;
    readonly files: ReadonlyMap<string, Uint8Array>;
  }>;
  /** A shipped showcase plugin's authored files, or `null` for a slug this build does not ship. */
  readonly readShowcaseSource: (slug: string) => Promise<ReadonlyMap<string, Uint8Array> | null>;
  /** The workbench's read-only mounts: the SDK's declarations, its plugin-author skill set and the showcase sources. */
  readonly readMounts: () => Promise<WorkbenchMounts>;
  /** A shipped showcase plugin's release-built bundle bytes, or `null`. */
  readonly readShowcaseBundle: (slug: string) => Promise<Uint8Array | null>;
  /** Install bundle bytes as the caller's plugin, or update the caller's row with its slug, through the plugin
   *  domain's own install and consent path. */
  readonly installPluginBundle: (caller: Principal, bundle: Uint8Array) => Promise<PluginView>;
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
  /** Start a session from a plugin: its root is an import snapshot of the source's files that records the source
   *  plugin and version. A showcase fork carries the authored source and the shipped bundle entries.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.importRefused` when the source breaks the workspace rules,
   *  and a NOT_FOUND for an install that is not the caller's or a slug this build does not ship. */
  readonly forkPlugin: (params: ForkBuddyPluginParams) => Promise<BuddySession>;
  /** Merge the fork's upstream into the session: a file changed on one side merges by itself, and a file changed on
   *  both waits for the caller's choice. Writes nothing unless it answers `merged`.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.mergeStale` when the choices name an upstream that has
   *  changed, `notFork` for a session with no import, and `handOffBinary` or `importRefused`. */
  readonly mergeUpstream: (params: MergeBuddyUpstreamParams) => Promise<BuddyUpstreamMerge>;
  /** Install the session's head as the caller's plugin through the plugin domain's install and consent path. The
   *  caller's act, never the buddy's.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.notBundle` when the head holds no `manifest.json` and `main.js`. */
  readonly installSession: (params: BuddySessionParams) => Promise<PluginView>;
  /** Remove buddy-database rows whose user or agent principal no longer exists in the main database. Boot runs it.
   *  @returns how many (owner, agent) pairs it purged. */
  readonly sweepOrphans: () => Promise<number>;
}
