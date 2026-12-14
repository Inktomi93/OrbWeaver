// Wire admin user management to the guard, session, producer and transport ops.

import type { DatabaseHandle } from "@orb/db/wiring";
import type { Clock } from "@orb/kit/time";
import type { AdminCardEmbedDeps, AdminContext, AdminService } from "#domain/admin";
import { createAdminCardEmbed, createAdminService, createAdminSessionPort } from "#domain/admin";
import type { CharacterService } from "#domain/character";
import type { EmbeddingsService } from "#domain/embeddings";
import type { SessionsService } from "#domain/sessions";
import type { AuditWiring } from "#foundation/observability";
import type { PasswordHasher } from "#infra/auth";
import type { ServerRestartPort } from "#src/ports/admin.needs.ts";
import type { LiveBuses } from "#transport/trpc";
import type { SessionSocketEviction } from "../http/index.ts";

/** Boot dependencies and precise sibling service capabilities wired into admin. */
export interface AdminComposeDeps {
  readonly emitUserEvent: LiveBuses["user"]["publishUserEvent"];
  readonly guards: AdminContext["guards"];

  readonly db: DatabaseHandle;
  readonly now: Clock;
  readonly newUserId: AdminContext["newUserId"];
  readonly hashPassword: PasswordHasher["hash"];
  /** The same post-commit connection seed sessions consumes. */
  readonly seedUserConnections: AdminContext["seedUserConnections"];
  readonly audit: AuditWiring["log"];
  readonly auditStatementAfterWrite: AuditWiring["statementAfterWrite"];
  readonly sessions: Pick<
    SessionsService,
    | "listForUser"
    | "revoke"
    | "revokeAllForUser"
    | "revokeAllForUserStatement"
    | "linkExternalIdStatement"
    | "settleUnclaimedLink"
    | "localUserInsertStatement"
    | "rolePolicy"
  >;
  /** Transport owns sockets; admin receives their eviction capability through its consumer port. */
  readonly sockets: SessionSocketEviction;
  readonly character: Pick<CharacterService, "getCard" | "loadCardText">;
  readonly embeddings: Pick<EmbeddingsService, "store">;
  /** The per-FUNDER role-client binder: the inline card embed writes into the CARD OWNER's own space (§7.5). */
  readonly roleClientsFor: AdminCardEmbedDeps["roleClientsFor"];
  /** The process restart `admin.restart` drives; the lifecycle owns the close and the exit. */
  readonly serverRestart: ServerRestartPort;
  readonly serverInstanceId: string;
}

export function buildAdmin(deps: AdminComposeDeps): AdminService {
  const { db, now, audit, sessions, character, embeddings } = deps;

  return createAdminService({
    db,
    now,
    newUserId: deps.newUserId,
    hashPassword: deps.hashPassword,
    seedUserConnections: deps.seedUserConnections,
    audit,
    auditStatementAfterWrite: deps.auditStatementAfterWrite,
    emitUserEvent: deps.emitUserEvent,
    sessions: createAdminSessionPort({
      listForUser: (userId) => sessions.listForUser(userId),
      revoke: (sessionId) => sessions.revoke(sessionId),
      revokeAllForUser: (userId) => sessions.revokeAllForUser(userId),
      revokeAllForUserStatement: sessions.revokeAllForUserStatement,
      linkExternalIdStatement: sessions.linkExternalIdStatement,
      settleUnclaimedLink: sessions.settleUnclaimedLink,
      localUserInsertStatement: sessions.localUserInsertStatement,
      evictUserSockets: (userId) => deps.sockets.evictUser(userId),
      isReservedHandle: sessions.rolePolicy.isReservedSignupHandle,
    }),
    embed: createAdminCardEmbed({
      getCard: (input) => character.getCard(input),
      loadCardText: (characterId) => character.loadCardText(characterId),
      store: (input) => embeddings.store(input),
      roleClientsFor: (userId) => deps.roleClientsFor(userId),
    }),
    guards: deps.guards,
    serverRestart: deps.serverRestart,
    serverInstanceId: deps.serverInstanceId,
  });
}
