// Production HTTP graph shared by the process lifecycle and in-process embedders. Identity still resolves
// once in createApp; this factory binds real session, seed, rate-limit and route owners.

import type { Principal } from "@orb/contracts/identity";
import type { Handle, SessionToken, UserId } from "@orb/kit/ids";
import { ownerFallbackCredentialInput, resolveOwnerFallbackCredential } from "#foundation/env/record";
import type { Logger, ObservabilityRings } from "#foundation/observability";
import { createDetachedSupervision } from "#foundation/observability";
import type { AuthConfig } from "#infra/auth";
import { createPasswordHasher, createRelayedFallbackNotice, ownerFallbackAllowed } from "#infra/auth";
import { createCas } from "#infra/storage";
import { createMemoryRecallInspector, createRpgTraceInspector } from "#transport/debug-recorders";
import type { AppDeps } from "../app.ts";
import { createApp } from "../app.ts";
import { createAuthSeam } from "../auth/index.ts";
import type { ServicesResult } from "../contract/services.ts";

type HttpAppDeps = Pick<
  AppDeps,
  | "now"
  | "db"
  | "isShuttingDown"
  | "credentialsKeyOk"
  | "inContainer"
  | "relayHosts"
  | "shareState"
  | "oidcProviderName"
  | "oidc"
  | "importStagingDir"
  | "physicalPeer"
  | "env"
  | "logger"
  | "rings"
> & {
  readonly built: Pick<
    ServicesResult,
    | "liveBuses"
    | "onChatTurnEnded"
    | "chatRpgOps"
    | "services"
    | "forwardJwtVerifier"
    | "trpcContext"
    | "multiHumanCapable"
    | "supervise"
    | "newOpaqueId"
    | "sessions"
    | "sockets"
    | "assets"
    | "exportService"
    | "portability"
    | "settleImportMemory"
    | "importWorldInfo"
    | "importCardScripts"
    | "exportCurrentCard"
    | "rpgTrace"
    | "wireCaptureOn"
    | "wireCaptureScope"
    | "recallRecorder"
    | "signupInvites"
    | "seedUserConnections"
    | "backgroundSeeder"
    | "contentSeeder"
    | "examplePluginSeeder"
    | "distributedPluginApplier"
    | "auditFailures"
    | "childProcessEnv"
  >;
  readonly authConfig: AuthConfig;
  readonly casDir: Parameters<typeof createCas>[0];
  readonly sessionSecret: Parameters<typeof createPasswordHasher>[0];
  readonly onOwnerClaimed: () => void;
};

// Both password-claim and first-run reads remain loopback-only, independently of the fallback peer policy.
function buildLocalAuthDeps(
  built: Pick<ServicesResult, "sessions" | "signupInvites" | "seedUserConnections">,
  sessionSecret: Parameters<typeof createPasswordHasher>[0],
  onOwnerClaimed: () => void,
): Required<Pick<AppDeps, "authenticate" | "firstRun" | "localFirstRun" | "signup">> {
  const { sessions } = built;
  const hasher = createPasswordHasher(sessionSecret);
  return {
    authenticate: (handle: Handle, password: string): Promise<UserId | null> => sessions.authenticate(handle, password),
    firstRun: {
      setOwnerPassword: async (plain: string): Promise<UserId | null> => {
        const claimed = await sessions.claimOwnerPassword(await hasher.hash(plain));
        if (claimed !== null) {
          onOwnerClaimed();
        }
        return claimed;
      },
      originAllowed: (peerIp: string | undefined, headers: Headers): boolean => ownerFallbackAllowed(peerIp, headers),
    },
    localFirstRun: async (peerIp: string | undefined, headers: Headers): Promise<boolean> =>
      ownerFallbackAllowed(peerIp, headers) ? await sessions.ownerNeedsPassword() : false,
    signup: {
      sessionIsLive: async (token: SessionToken): Promise<boolean> => (await sessions.validate(token)) !== null,
      invites: built.signupInvites,
      isReservedHandle: sessions.rolePolicy.isReservedSignupHandle,
      handleTaken: (handle: Handle): Promise<boolean> => sessions.signupHandleTaken(handle),
      hashPassword: (plain: string): Promise<string> => hasher.hash(plain),
      seedUserConnections: built.seedUserConnections,
    },
  };
}

/** Assemble the real HTTP edge from the production services graph and one authentication snapshot. */
export function createHttpApp(deps: HttpAppDeps): ReturnType<typeof createApp> {
  const { built, authConfig, now, db } = deps;
  const { supervise, newOpaqueId } = built;
  let seedQueue: Promise<void> = Promise.resolve();
  let seedRuns = 0;
  return createApp({
    logger: deps.logger,
    rings: deps.rings,
    auditFailures: built.auditFailures,
    childProcessEnv: built.childProcessEnv,
    liveBuses: built.liveBuses,
    onChatTurnEnded: built.onChatTurnEnded,
    chatMembership: built.chatRpgOps.getMembership,
    authConfig,
    now,
    newOpaqueId,
    db,
    env: deps.env,
    ...(deps.physicalPeer === undefined ? {} : { physicalPeer: deps.physicalPeer }),
    importStagingDir: deps.importStagingDir,
    seam: createAuthSeam({
      logger: deps.logger,
      emitUserEvent: built.liveBuses.user.publishUserEvent,
      sessions: built.sessions,
      config: authConfig,
      ...(built.forwardJwtVerifier === undefined ? {} : { verifyForwardJwt: built.forwardJwtVerifier }),
      ownerFallbackIsOperatorCredential: resolveOwnerFallbackCredential(ownerFallbackCredentialInput(deps.env)),
      relayedFallbackNotice: createRelayedFallbackNotice(now, deps.logger),
      relayHosts: deps.relayHosts,
    }),
    services: built.services,
    trpcContext: built.trpcContext,
    multiHumanCapable: built.multiHumanCapable,
    sockets: built.sockets,
    ...(built.rpgTrace === undefined ? {} : { rpgTrace: createRpgTraceInspector(built.rpgTrace) }),
    wireCapture: built.wireCaptureOn,
    ...(built.wireCaptureScope === undefined ? {} : { wireCaptureScope: built.wireCaptureScope }),
    memoryRecall: createMemoryRecallInspector(built.recallRecorder),
    assets: built.assets,
    cas: createCas(deps.casDir, deps.logger),
    character: built.services.character,
    exportService: built.exportService,
    portability: built.portability,
    settleImportMemory: built.settleImportMemory,
    importWorldInfo: built.importWorldInfo,
    importCardScripts: built.importCardScripts,
    exportCurrentCard: built.exportCurrentCard,
    sessions: built.sessions,
    isShuttingDown: deps.isShuttingDown,
    credentialsKeyOk: deps.credentialsKeyOk,
    inContainer: deps.inContainer,
    relayHosts: deps.relayHosts,
    shareState: deps.shareState,
    seedUserCharacters: (principal: Principal): void => {
      const attrs = { userId: principal.userId };
      // Seeding is one queue for the process, across users and seeders, because every seeder draws from the
      // injected id source: concurrent seeders let I/O timing decide which row gets which id, and a seeded
      // replay could not reproduce its own fixture. Each step keeps its own span and failure report, so one
      // failed seeder still leaves the next one running. The trace keys count runs instead of drawing an id: this
      // hook fires on every authed request, and a request-time draw would race the queued seed's own ids.
      seedRuns += 1;
      const runKey = `seed-user:${principal.userId}:${String(seedRuns)}`;
      const run = seedQueue.then(() => seedUser(built, principal, runKey, deps));
      // The supervise below reports this run's failure; the queue only orders, so a failed run never stalls the next.
      seedQueue = run.then(
        () => undefined,
        () => undefined,
      );
      supervise(runKey, "seed.user", attrs, () => run);
    },
    oidcProviderName: deps.oidcProviderName,
    ...(authConfig.mode === "local" ? buildLocalAuthDeps(built, deps.sessionSecret, deps.onOwnerClaimed) : {}),
    ...(deps.oidc === undefined ? {} : { oidc: deps.oidc }),
  });
}

/** One user's seeders in order. Cards dress through scene plates, so their seed follows the background seed. */
async function seedUser(
  built: Pick<HttpAppDeps["built"], "backgroundSeeder" | "contentSeeder" | "examplePluginSeeder" | "distributedPluginApplier">,
  principal: Principal,
  runKey: string,
  observed: { readonly logger: Logger; readonly rings: ObservabilityRings },
): Promise<void> {
  const attrs = { userId: principal.userId };
  const { superviseSettled } = createDetachedSupervision(observed.logger, observed.rings.traces);
  await superviseSettled(`${runKey}:content`, "seed.user.content", attrs, () =>
    built.backgroundSeeder.ensureSeeded(principal).then((): Promise<void> => built.contentSeeder.ensureSeeded(principal)),
  );
  await superviseSettled(`${runKey}:example-plugin`, "seed.user.example-plugin", attrs, () => built.examplePluginSeeder.ensureSeeded(principal));
  await superviseSettled(`${runKey}:distributed-plugins`, "seed.user.distributed-plugins", attrs, () =>
    built.distributedPluginApplier.ensureApplied(principal),
  );
}
