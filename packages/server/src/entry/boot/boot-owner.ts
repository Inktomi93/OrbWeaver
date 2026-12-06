// Boot's pre-assembly owner step: compose takes the owner id, so a transient sessions service resolves or seeds the
// owner first. Every root that stands for a booted box (the process, the test harness) runs this one step.

import type { DatabaseHandle } from "@orb/db/wiring";
import type { IdSource, UserId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { SessionsRolePolicy, SessionsService } from "#domain/sessions";
import { createSessionsService } from "#domain/sessions";
import type { AuditWiring, Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";
import type { PasswordHasher } from "#infra/auth";
import type { SessionsCrypto } from "../compose/sessions-crypto.ts";
import { seedOwner } from "./seed-owner.ts";

/** A seeded-mode boot: `seedOwner` mints or heals the OWNER_HANDLES row, with the local first-boot password when set. */
export interface BootOwnerSeed {
  readonly initialPassword?: string;
  readonly hashPassword?: PasswordHasher["hash"];
}

export interface BootOwnerInput {
  readonly logger: Logger;
  /** The root's audit writer, the same wiring compose receives. */
  readonly audit: AuditWiring["log"];
  readonly db: DatabaseHandle;
  readonly now: Clock;
  readonly idSource: IdSource;
  readonly rolePolicy: SessionsRolePolicy;
  /** The identity provider this box's sign-in verifies (`subjectIssuerOf`), the transient service's as compose's. */
  readonly subjectIssuer: string | null;
  readonly sessionSecret: string | null;
  readonly sessionsCrypto: SessionsCrypto;
  /** `null` in OIDC mode: the IdP's first owner-policy login mints the owner, so boot only reads an existing row. */
  readonly ownerSeed: BootOwnerSeed | null;
}

export interface BootOwner<Owner extends UserId | undefined = UserId | undefined> {
  /** The transient sessions service; it resolves boot Principals until compose owns the real one. */
  readonly sessions: SessionsService;
  readonly ownerId: Owner;
}

async function seededOwnerId(sessions: SessionsService, input: BootOwnerInput, seed: BootOwnerSeed): Promise<UserId> {
  const ownerIds = await seedOwner({ logger: input.logger, db: input.db, sessions, ownerHandles: input.rolePolicy.ownerHandles(), ...seed });
  const seededId = ownerIds[0];
  if (seededId === undefined) {
    throw new Error("boot: seedOwner returned no owner id (OWNER_HANDLES resolved empty)");
  }
  // BELT: `ownerId` must name a REAL row, not merely be defined. Everything after binds to it — the owner
  // role-clients bundle, the boot Principal, and every owner-scoped seed — and the boot Principal is
  // ROW-DERIVED through `principalFromRow`, which deliberately DEGRADES an unknown id to `role:"user"`
  // (the frozen-host bridge needs that; a boot does not). So a defined-but-dangling id would seed the whole
  // box under a non-owner principal against a row that does not exist, silently. `ensureUser` refuses to
  // fabricate an id upstream; this is the boot-side floor beneath it — one read, fail-closed.
  if ((await sessions.loadUserById(seededId)) === null) {
    throw new Error(`boot: seedOwner returned owner id ${seededId} but no users row carries it — refusing to boot on a phantom owner`);
  }
  return seededId;
}

async function existingOwnerId(sessions: SessionsService, logger: Logger): Promise<UserId | undefined> {
  const ownerId = await sessions.getOwnerUserId();
  if (ownerId !== undefined) {
    getLog(logger).info({ ownerId }, "boot(oidc): existing owner row found (from a prior OIDC login)");
  } else {
    getLog(logger).info("boot(oidc): no owner row yet — the first owner-policy OIDC login will create it; owner-dependent boot seeds are deferred");
  }
  return ownerId;
}

/** Resolve the owner before compose: seed it in every seeded mode, read the existing row in OIDC mode. */
export function prepareBootOwner(input: BootOwnerInput & { readonly ownerSeed: BootOwnerSeed }): Promise<BootOwner<UserId>>;
export function prepareBootOwner(input: BootOwnerInput): Promise<BootOwner>;
export async function prepareBootOwner(input: BootOwnerInput): Promise<BootOwner> {
  const sessions = createSessionsService({
    logger: input.logger,
    audit: input.audit,
    rolePolicy: input.rolePolicy,
    subjectIssuer: input.subjectIssuer,
    db: input.db,
    now: input.now,
    idSource: input.idSource,
    crypto: input.sessionsCrypto,
    sessionSecret: input.sessionSecret,
    seedUserConnections: seededByBootSweep,
  });
  const ownerId = input.ownerSeed === null ? await existingOwnerId(sessions, input.logger) : await seededOwnerId(sessions, input, input.ownerSeed);
  return { sessions, ownerId };
}

// The owner this transient service mints gets its local-light rows from `seedLocalLightOnBoot`, which every booted root
// runs once compose exists: the seed asks the runtime which tasks a row serves, and no runtime exists before compose.
function seededByBootSweep(): Promise<void> {
  return Promise.resolve();
}
