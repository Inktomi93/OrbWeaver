import type { Db } from "@orb/db";
import type { BootDatabaseHandle, DbAssemblyInput } from "@orb/db/wiring";
import type { Clock } from "@orb/kit/time";
import type { AuditWiring, Logger } from "#foundation/observability";
import type { PasswordHasher } from "#infra/auth";
import type { BootSecretResolution } from "#infra/crypto";
import type { SessionsService } from "./service.ts";

/** Trusted boot owner provisioning; no owner Principal exists before this operation. */
export interface SeedOwnerContext {
  readonly logger: Logger;
  readonly db: Db;
  readonly sessions: Pick<SessionsService, "ensureUser" | "renameUserHandle">;
  readonly ownerHandles: readonly string[];
  /** AUTH_MODE=local only: the cleartext first-boot owner password. Never logged. */
  readonly initialPassword?: string;
  /** Present iff `initialPassword` is. Injected, not constructed here — infra/auth is the sole hashing home. */
  readonly hashPassword?: PasswordHasher["hash"];
}

/** The boot caller holds only the inert handle; sessions opens its own query context. */
export type SeedOwnerParams = DbAssemblyInput<SeedOwnerContext>;

/** Operator recovery of the owner's local password from a shell on the box; no owner Principal exists there. */
export interface ResetOwnerPasswordContext {
  readonly db: Db;
  readonly now: Clock;
  /** The `changes()`-guarded audit insert that rides the password write's batch. */
  readonly auditStatementAfterWrite: AuditWiring["statementAfterWrite"];
}

/** The recovery entry holds only the inert handle; sessions opens its own query context. */
export type ResetOwnerPasswordParams = DbAssemblyInput<ResetOwnerPasswordContext>;

/** Pre-compose secret settlement; the sessions domain's own password and session-token probes precede the
 *  other domains' dependency probes. */
export interface SettleSessionSecretParams {
  readonly db: BootDatabaseHandle;
  readonly resolution: BootSecretResolution<string>;
  readonly hasOtherDependents: () => Promise<boolean>;
  readonly createKeyfile: (path: string) => string | null;
}
