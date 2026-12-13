// The Node harness assembles the production graph once. Only clocks, business entropy, scheduling and
// external execution vary; identity, policy, persistence and accounting stay with their production owners.
// A root binds a public interface only with `allowPublicBind: true`: a production record binds every interface.

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execPath } from "node:process";
import { setTimeout as delay, setImmediate } from "node:timers/promises";
import type { AuthMode, RequestPrincipal, RequestTransport, UserRole } from "@orb/contracts/identity";
import { AUTH_MODE_KEY, BARE_METAL_ENV_FILE, handleSchema, SESSION_COOKIE_NAMES } from "@orb/contracts/identity";
import type { BuddyDb, Db } from "@orb/db";
import { buddyDatabaseHandle, databaseHandle } from "@orb/db/wiring-driver";
import type { AgentSdkNativeOptions, AgentSdkQuery, AgentSdkSpawn, LocalLightModelCache } from "@orb/inference";
import { createBinding } from "@orb/kit/binding";
import type { ExternalId, Handle, SessionToken, UserId, WorkloadId } from "@orb/kit/ids";
import { createIdSource } from "@orb/kit/ids";
import { isAdmin } from "@orb/server/domain/guards";
import { stagedOwnerRoot } from "@orb/server/domain/import";
import type { SessionsRolePolicy } from "@orb/server/domain/sessions";
import { createResolveUserEnabled, createSessionsRolePolicy } from "@orb/server/domain/sessions";
import type { ShareGraph, ShareGraphOptions } from "@orb/server/domain/share";
import type { WorkloadRunnerAssemblyDeps } from "@orb/server/domain/workloads";
import { loadWorkload, runWorkload, tickWorkloadSchedules } from "@orb/server/domain/workloads";
import { authConfigFromEnv, createAuthSeam, createBoxOwnerRead, createHostPrincipalResolver, subjectIssuerOf } from "@orb/server/entry/auth";
import type { BootOwner } from "@orb/server/entry/boot";
import { announceOwnerClaim, prepareBootOwner, removeOwnerClaimFileOnSpend, runPostComposeBoot } from "@orb/server/entry/boot";
import type { createConfiguredOidc, createHttpApp, ServicesDeps, ServicesResult } from "@orb/server/entry/compose";
import { OWNER_CLAIM_URL_FILE_NAME } from "@orb/server/foundation/data-layout";
import type { Env } from "@orb/server/foundation/env/record";
import { bindPostureInput, childEnvFrom, exportsOwnerFallback, resolveBindPosture } from "@orb/server/foundation/env/record";
import { createAuditWiring, createLogger, createObservabilityRings, getLog } from "@orb/server/foundation/observability";
import { systemConnector, systemFetch } from "@orb/server/infra/network";
import { createScopedTimers } from "@orb/server/infra/timers";
import { appRouter, createCaller } from "@orb/server/transport/trpc";
import { inheritedProcessEnv } from "@orb/tooling/floor/process/process-env";
import type { Clock } from "../iso/clock.ts";
import { createFrozenClock } from "../iso/clock.ts";
import type { SeededIds } from "../iso/ids.ts";
import { createSeededIds } from "../iso/ids.ts";
import type { ControlledTimers } from "../iso/timers.ts";
import { createControlledTimers } from "../iso/timers.ts";
import { bootGrantFor } from "./boot-grant.ts";
import { freshBuddyDb, freshDb } from "./db.ts";
import type { EnvSeamOptions, RawEnvInput } from "./env-seams.ts";
import { harnessEnv } from "./env-seams.ts";
import type { OwnedHttpRequests } from "./http.ts";
import { createOwnedHttpRequests } from "./http.ts";
import type { RootObservability } from "./observed.ts";
import { observeRoot } from "./observed.ts";

type AuthConfig = ReturnType<typeof authConfigFromEnv>;

/** The root's options. Every env key reaches the record through its {@link ENV_SEAMS} row: the named options in
 *  {@link EnvSeamOptions}, or `env` for a raw row. */
export interface ServerHarnessOptions
  extends EnvSeamOptions,
    Partial<Pick<ServicesDeps, "secretBoxKey" | "variantDir" | "holder" | "showcaseBundles" | "extractorVersions" | "serverRestart" | "envFilePath">> {
  /** Raw values for the raw rows, parsed with the rest of the record by the production parse, so a value production
   *  refuses is refused here. */
  readonly env?: RawEnvInput;
  /** Scripted network seams; an omitted resolver refuses, an omitted fetch is the provider transport (services) or
   *  the real platform fetch behind the refusing resolver (sharing). */
  readonly networkExecution?: Partial<ServicesDeps["networkExecution"]> | undefined;
  readonly share?: Pick<ShareGraphOptions, "relay" | "acme">;
  readonly relayDir?: string;
  readonly secretsDir?: string;
  readonly pluginSpawn?: NonNullable<ServicesDeps["pluginExecution"]>["spawn"];
  readonly db?: Db;
  /** The buddy database; a supplied one remains its caller's resource, like {@link db}. */
  readonly buddyDb?: BuddyDb;
  readonly startJobs?: boolean;
  /** Raise boot's stale embedding-space re-index at construction, as a booted box does. A root over a stored database that must stay
   *  byte-for-byte as its owner left it (an owner dataset clone and its source) sets `false`: the re-index queues work and moves scope rows. */
  readonly bootReindex?: boolean;
  readonly workloadExecutionSignal?: AbortSignal;
  readonly clock?: Clock;
  /** Ownership transfers to this root; the supplied scheduler is disposed even when construction fails. */
  readonly timers?: ControlledTimers;
  readonly temporaryParentDir?: ReturnType<typeof tmpdir>;
  readonly ids?: SeededIds;
  readonly random?: () => number;
  /** Fields laid over the record's `authConfigFromEnv`, only for a pairing the env parse refuses, such as `single-user`
   *  with `deny`. Every reader of the record still sees the record's posture, so an accepted pairing goes in `env`. */
  readonly authConfig?: Partial<AuthConfig>;
  readonly physicalPeer?: Parameters<typeof createHttpApp>[0]["physicalPeer"];
  readonly ownerId?: UserId;
  readonly providerFetch?: typeof fetch;
  /** Real-time milliseconds every {@link ServerTestHarness.internalCallerFor} call waits before it runs, so detached work
   *  runs ahead of a producer's next write; the corpus determinism test sets it to expose a producer that skips a settle. */
  readonly callerStallMs?: number;
  /** Refuse a mutation through {@link ServerTestHarness.internalCallerFor} that starts while detached work from this root
   *  (a turn's memory build, an admitted workload step) is still running. Such a write draws seeded ids beside that work
   *  in an order the I/O timing picks; the producer settles first with `settleBackground`. */
  readonly refuseUnsettledWrites?: boolean;
  readonly sdkQuery?: AgentSdkQuery;
  readonly sdkSpawn?: AgentSdkSpawn;
  readonly sdkNative?: AgentSdkNativeOptions;
  /** Variables laid over the root's fixed host env, so a test can plant what the agent child's allowlist must refuse. */
  readonly hostEnv?: Readonly<Record<string, string>>;
  readonly runtimeSpan?: NonNullable<ServicesDeps["providerSeams"]>["span"];
  readonly modelKernelModule?: NonNullable<NonNullable<ServicesDeps["providerSeams"]>["localLight"]>["kernelModule"];
  readonly allowRemoteModels?: NonNullable<NonNullable<ServicesDeps["providerSeams"]>["localLight"]>["allowRemoteModels"];
  /** Scripts the physical model calls of the local-light backend, replacing its worker; the backend's scheduling and task code stay production. */
  readonly localLightCache?: LocalLightModelCache;
  /** The production sessions crypto both the boot-owner step and the graph receive; a test passes one to spy on it. */
  readonly sessionsCrypto?: ServicesDeps["sessionsCrypto"];
}

export type ServerRuntimeTime = Pick<ServicesDeps, "now" | "monotonicNow" | "timers">;

type SuppliedIdHarnessOptions = Omit<ServerHarnessOptions, "ids" | "ownerId"> & {
  readonly ownerId: UserId;
  readonly idSource: ServicesDeps["idSource"];
  readonly ids?: never;
};

/** Native long-running consumers supply entry-owned time; deterministic callers keep their existing controls. */
export type NativeServerHarnessOptions = Omit<SuppliedIdHarnessOptions, "clock" | "timers"> & {
  readonly time: ServerRuntimeTime;
  readonly clock?: never;
  readonly timers?: never;
};

/** Raw env keys whose record composes `mode`. */
export type AuthModeEnv<Mode extends AuthMode> = NonNullable<ServerHarnessOptions["env"]> & { readonly [AUTH_MODE_KEY]: Mode };

/** Only `oidc` boots with no owner, so an unclaimed root states that mode in its record or, for a pairing the parse
 *  refuses, in its overlay. */
export type UnclaimedServerHarnessOptions = Omit<ServerHarnessOptions, "ownerId" | "authConfig" | "env"> & { readonly ownerId: null } & (
    | { readonly env: AuthModeEnv<"oidc">; readonly authConfig?: Partial<AuthConfig> }
    | { readonly env?: RawEnvInput; readonly authConfig: Partial<AuthConfig> & { readonly mode: "oidc" } }
  );

// What an actor mint hands back: the account's id and handle, never a stored users row (Spine-Testing §9).
interface ActorAccount {
  readonly id: UserId;
  readonly handle: Handle;
}

/** The account a claimed root mints: `sessions.ensureUser`, then the owner's audited admin verbs for each field. */
export interface ActorSpec {
  /** Defaults to a fresh seeded handle; an already-held handle is refused, never adopted. */
  readonly handle?: Handle;
  /** The owner is the bootstrap row; no verb mints a second one. */
  readonly role?: Exclude<UserRole, "owner">;
  readonly enabled?: boolean;
  /** Bound through `admin.linkSsoIdentity`. */
  readonly externalId?: ExternalId;
  /** Stored through `admin.resetPassword`, so the hash is the root's own peppered credential. */
  readonly password?: string;
}

/** An unclaimed root has no owner to run admin verbs, so its accounts arrive the way SSO users do: through
 *  `sessions.provisionIdentity`, with `enabled: false` as the pending-approval state. */
interface UnclaimedActorSpec extends Pick<ActorSpec, "handle" | "enabled" | "externalId"> {
  readonly email?: string;
}

/** A tRPC caller bound to the Principal the request seam admits for a user, anonymous when it refuses them; `signal`
 *  ends the subscriptions it opens. */
type InternalCallerFor = (userId: UserId | null, signal?: AbortSignal) => Promise<ReturnType<typeof createCaller>>;

// The cookie arm reads only its transport's own cookie name, so the in-process admission speaks plain http.
const IN_PROCESS_TRANSPORT = "http" satisfies RequestTransport;
// The cookie arm runs only in a cookie mode; it reads nothing else of the config, so a root in any mode admits the same way.
const COOKIE_ADMISSION_MODE = "local" satisfies AuthMode;
/** The user agent on every session the harness signs in for an internal caller, so a case counting the sessions a
 *  login minted can tell them apart. */
export const INTERNAL_CALLER_USER_AGENT = "orbweaver-testkit-internal-caller";

/** Admit `userId` through the request seam's cookie arm with a real session, the way a signed-in browser is admitted:
 *  `sessions.validate` re-reads the account, so a disabled or agent account answers `null`. One session per user is
 *  kept and signed in afresh once when the seam refuses it, so an expired or revoked session is not mistaken for a
 *  refused account. */
function createRequestAdmission(
  app: Pick<ServicesResult, "sessions" | "liveBuses">,
  logger: ServicesDeps["logger"],
  authConfig: AuthConfig,
): (userId: UserId) => Promise<RequestPrincipal | null> {
  const seam = createAuthSeam({
    logger,
    emitUserEvent: app.liveBuses.user.publishUserEvent,
    sessions: app.sessions,
    config: { ...authConfig, mode: COOKIE_ADMISSION_MODE },
  });
  const tokens = new Map<UserId, SessionToken>();
  const admit = async (token: SessionToken): Promise<RequestPrincipal | null> => {
    const cookie = `${SESSION_COOKIE_NAMES[IN_PROCESS_TRANSPORT]}=${encodeURIComponent(token)}`;
    return (await seam.resolvePrincipal(new Headers({ cookie }), { transport: IN_PROCESS_TRANSPORT })).principal;
  };
  return async (userId) => {
    const held = tokens.get(userId);
    const kept = held === undefined ? null : await admit(held);
    if (kept !== null) {
      return kept;
    }
    // An id with no account can hold no session, so it signs in as nobody, as it would over HTTP.
    if ((await app.sessions.loadUserById(userId)) === null) {
      return null;
    }
    const { token } = await app.sessions.create({ userId, userAgent: INTERNAL_CALLER_USER_AGENT });
    tokens.set(userId, token);
    return await admit(token);
  };
}

// The tRPC caller is a recursive callable proxy, so each path segment stays both readable and callable; every procedure
// is async, so delaying the call keeps its contract. Methods run against their own owner, never the wrapper.
function stallCaller<T extends object>(target: T, stallMs: number, owner?: object): T {
  return new Proxy(target, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key);
      return value !== null && (typeof value === "object" || typeof value === "function") ? stallCaller(value, stallMs, object) : value;
    },
    async apply(procedure, _receiver, args: unknown[]) {
      if (typeof procedure !== "function") {
        throw new TypeError("a stalled caller path is not callable");
      }
      await delay(stallMs);
      const result: unknown = await Reflect.apply(procedure, owner, args);
      return result;
    },
  });
}

// The router's procedure table is untyped at this depth, so the kind is read as data.
function procedureKind(procedure: unknown): unknown {
  const def: unknown = (typeof procedure === "function" || typeof procedure === "object") && procedure !== null ? Reflect.get(procedure, "_def") : undefined;
  return typeof def === "object" && def !== null ? Reflect.get(def, "type") : undefined;
}

const MUTATION_KIND = "mutation";
const MUTATION_PATHS: ReadonlySet<string> = new Set(
  Object.entries(appRouter._def.procedures).flatMap(([path, procedure]) => (procedureKind(procedure) === MUTATION_KIND ? [path] : [])),
);

/** Whether the root's detached work is idle now. An idle tracker settles on microtasks, which run before the immediate;
 *  work that waits on I/O or a timer does not. */
async function backgroundIdle(settleBackground: () => Promise<void>): Promise<boolean> {
  return await Promise.race([settleBackground().then(() => true), setImmediate().then(() => false)]);
}

// Reads are left alone: a producer polls a running workload's row while it runs, and a read draws no seeded id.
function settledWriteCaller<T extends object>(target: T, settleBackground: () => Promise<void>, path: readonly string[] = [], owner?: object): T {
  return new Proxy(target, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key);
      return typeof key === "string" && value !== null && (typeof value === "object" || typeof value === "function")
        ? settledWriteCaller(value, settleBackground, [...path, key], object)
        : value;
    },
    async apply(procedure, _receiver, args: unknown[]) {
      if (typeof procedure !== "function") {
        throw new TypeError("a guarded caller path is not callable");
      }
      const name = path.join(".");
      if (MUTATION_PATHS.has(name) && !(await backgroundIdle(settleBackground))) {
        throw new Error(
          `${name} started while detached work from this root was still running, so its seeded ids would follow timing. Await root.settleBackground() before this write.`,
        );
      }
      const result: unknown = await Reflect.apply(procedure, owner, args);
      return result;
    },
  });
}

class ComposedServerRoot {
  readonly #app: ServicesResult;
  readonly #db: Db;
  readonly #internalCallerFor: InternalCallerFor;
  readonly #http: Pick<OwnedHttpRequests, "request" | "routes">;

  static holds(root: ComposedServerRoot): boolean {
    return #internalCallerFor in root;
  }

  constructor(app: ServicesResult, db: Db, internalCallerFor: InternalCallerFor, http: Pick<OwnedHttpRequests, "request" | "routes">) {
    this.#app = app;
    this.#db = db;
    this.#internalCallerFor = internalCallerFor;
    this.#http = http;
  }

  get app(): ServicesResult {
    return this.#app;
  }

  get services(): ServicesResult["services"] {
    return this.#app.services;
  }

  get db(): Db {
    return this.#db;
  }

  get internalCallerFor(): InternalCallerFor {
    return this.#internalCallerFor;
  }

  get http(): Pick<OwnedHttpRequests, "request" | "routes"> {
    return this.#http;
  }
}

/** Persisted producers require the actual composed root, not a structural bag of replacement operations. */
export type ServerProducerRoot = ComposedServerRoot;

/** Runtime custody backs the nominal producer type when a caller bypasses TypeScript with a cast. */
export function assertServerProducerRoot(root: ServerProducerRoot): void {
  if (!ComposedServerRoot.holds(root)) {
    throw new Error("Corpus capture requires a real server root");
  }
}

export interface UnclaimedServerTestHarness extends ComposedServerRoot, Omit<ServerTestHarness, "ownerId" | "actor"> {
  readonly actor: (spec?: UnclaimedActorSpec) => Promise<ActorAccount>;
}

export interface ServerTestHarness extends ComposedServerRoot, AsyncDisposable {
  readonly app: ServicesResult;
  /** The root's logger: every line the graph writes outside a request goes through it, so a suite spies on it. */
  readonly logger: ServicesDeps["logger"];
  /** The root's own rings, which every writer in its graph feeds. */
  readonly rings: ServicesDeps["rings"];
  /** What this root logged and traced, read from its own rings; another root's lines never appear here. */
  readonly observability: RootObservability;
  readonly services: ServicesResult["services"];
  readonly db: Db;
  /** The env record this root parsed and composed with. */
  readonly env: Env;
  readonly clock: Clock;
  readonly ids: SeededIds;
  readonly idSource: ReturnType<typeof createIdSource>;
  readonly timers: Omit<ControlledTimers, keyof Disposable>;
  readonly ownerId: UserId;
  readonly principalFor: ReturnType<typeof createHostPrincipalResolver>;
  /** The Principal the request seam's cookie arm admits for a user, for a direct call to a verb that spends the
   *  caller's own account. Throws when the seam refuses the account, as a disabled or agent account is refused over
   *  HTTP; {@link ServerTestHarness.principalFor} is the stored-id resolver, which reads no enabled gate. */
  readonly requestPrincipalFor: (userId: UserId) => Promise<RequestPrincipal>;
  /** The funder's role clients through the runtime's own binder, under that user's row-derived Principal. */
  readonly roleClientsFor: (userId: UserId) => Promise<ReturnType<ServicesResult["runtime"]["roleClientsFor"]>>;
  /** Internal tRPC calls under the Principal the request seam's cookie arm admits; HTTP owns the transport proof. */
  readonly internalCallerFor: InternalCallerFor;
  readonly actor: (spec?: ActorSpec) => Promise<ActorAccount>;
  readonly http: Pick<OwnedHttpRequests, "request" | "routes">;
  readonly listen: () => Promise<Readonly<AddressInfo>>;
  readonly importStagingDir: string;
  /** Where the import routes stage one account's uploads under {@link ServerTestHarness.importStagingDir}. */
  readonly stagedImportsOf: (userId: UserId) => string;
  /** Every procedure path the root's `/api/trpc` mount serves. */
  readonly trpcProcedures: ReadonlySet<string>;
  readonly modelCacheDir: string;
  readonly relayDir: string;
  readonly secretsDir: string;
  readonly ownerClaimFile?: string;
  readonly settleBackground: ServicesResult["settleBackground"];
  readonly workloadExecutionSignal?: ServerHarnessOptions["workloadExecutionSignal"];
  /** The runner deps this root's own workload driver uses, so a suite runs one admitted row the way it does. */
  readonly workloadExecution: WorkloadRunnerAssemblyDeps;
  readonly runAdmittedWorkload?: (id: WorkloadId, signal: AbortSignal) => Promise<void>;
  readonly tickWorkloadSchedules?: () => Promise<void>;
  readonly settleSharing: ShareGraph["settle"];
}

interface SuppliedIdServerTestHarness extends ComposedServerRoot, Omit<ServerTestHarness, "ids"> {}

export interface NativeServerTestHarness extends ComposedServerRoot, Omit<SuppliedIdServerTestHarness, "clock" | "timers"> {
  readonly clock: Pick<Clock, "now">;
  readonly timers: ServicesDeps["timers"];
}

type HarnessIdentity = Pick<ServicesDeps, "idSource" | "newOpaqueId"> & ({ readonly ids: SeededIds } | { readonly ownerId: UserId });

function harnessIdentity(options: ServerHarnessOptions | UnclaimedServerHarnessOptions | SuppliedIdHarnessOptions): HarnessIdentity {
  if ("idSource" in options) {
    return { ownerId: options.ownerId, idSource: options.idSource, newOpaqueId: options.idSource.uuid };
  }
  const ids = options.ids ?? createSeededIds();
  return { ids, idSource: createIdSource(ids.next), newOpaqueId: ids.uuid };
}

type HarnessScheduling =
  | (Pick<NativeServerTestHarness, "clock" | "timers" | "ownerId"> & { readonly native: true; readonly monotonicNow: ServicesDeps["monotonicNow"] })
  | { readonly native: false; readonly clock: Clock; readonly timers: ControlledTimers; readonly monotonicNow: ServicesDeps["monotonicNow"] };

function harnessScheduling(
  options: NativeServerHarnessOptions | ServerHarnessOptions | UnclaimedServerHarnessOptions,
  lifetime: AsyncDisposableStack,
): HarnessScheduling {
  if ("time" in options) {
    return {
      native: true,
      ownerId: options.ownerId,
      clock: { now: options.time.now },
      timers: lifetime.use(createScopedTimers(options.time.timers)),
      monotonicNow: options.time.monotonicNow,
    };
  }
  const clock = options.clock ?? createFrozenClock();
  return { native: false, clock, timers: lifetime.use(options.timers ?? createControlledTimers(clock)), monotonicNow: clock.now };
}

export { SECRET_BOX_TEST_KEY } from "./secret-box-key.ts";

const SESSION_SECRET = "server-harness-session-secret-at-least-32-chars";
const IN_PROCESS_CLIENT_IP = "127.0.0.1";

// A root's agent child env is fixed, not the developer's shell: the only host fact a native child needs is the
// directory of the node binary this run executes, so `node` resolves to the same runtime.
const noHostEnv: ServicesDeps["hostEnvAllowlist"] = () => ({ ["PATH"]: dirname(execPath) });
// A root's inheriting children (tar, ffmpeg, git, the Workers) start from the run's own environment through the
// production builder, as they inherited it before the builder existed.
const harnessChildEnv: ServicesDeps["childProcessEnv"] = () => childEnvFrom(inheritedProcessEnv());

// The root's record is its whole environment, so a record that sets AUTH_MODE is the environment that supplied it.
function authModeSourceOf(options: Pick<ServerHarnessOptions, "env">): ServicesDeps["authModeSource"] {
  return options.env?.[AUTH_MODE_KEY] === undefined ? "default" : "process-env";
}

// The root's `.env` sits in its own directory, so a sign-in switch never writes the checkout's; a test that drives the
// switch supervises the restart.
function processSlotsOf(
  options: Pick<ServerHarnessOptions, "envFilePath" | "serverRestart">,
  rootDir: string,
  unsupervised: ServicesDeps["serverRestart"],
): Pick<ServicesDeps, "envFilePath" | "serverRestart"> {
  return { envFilePath: options.envFilePath ?? join(rootDir, BARE_METAL_ENV_FILE), serverRestart: options.serverRestart ?? unsupervised };
}

function refusingProviderFetch(): typeof fetch {
  return (): Promise<Response> => Promise.reject(new Error("server harness: unscripted external provider execution"));
}

const refusingPluginSpawn: NonNullable<NonNullable<ServicesDeps["pluginExecution"]>["spawn"]> = (): never => {
  throw new Error("server harness: unscripted external plugin execution");
};

const refusingSdkQuery: AgentSdkQuery = (): never => {
  throw new Error("server harness: unscripted external SDK execution");
};

const refusingSdkSpawn: AgentSdkSpawn = (): never => {
  throw new Error("server harness: unscripted external SDK subprocess execution");
};

function refusingResolver(): Promise<never> {
  return Promise.reject(new Error("server harness: unscripted external address resolution"));
}

/** The scripted network seams over a fallback fetch; an unscripted resolver always refuses. */
function networkExecutionOf(options: Pick<ServerHarnessOptions, "networkExecution">, fallbackFetch: typeof fetch): ServicesDeps["networkExecution"] {
  return { fetch: options.networkExecution?.fetch ?? fallbackFetch, resolver: options.networkExecution?.resolver ?? refusingResolver };
}

// The local-light cache directory stays the record's `LOCAL_LIGHT_CACHE_DIR`, which compose reads itself; the cache object
// itself can be injected through `localLightCache`.
function providerExecutionOf(
  options: Pick<ServerHarnessOptions, "sdkQuery" | "sdkSpawn" | "sdkNative" | "modelKernelModule" | "allowRemoteModels" | "localLightCache" | "runtimeSpan">,
): NonNullable<ServicesDeps["providerSeams"]> {
  return {
    agentSdk: {
      ...(options.sdkQuery === undefined && (options.sdkSpawn !== undefined || options.sdkNative !== undefined)
        ? {}
        : { query: options.sdkQuery ?? refusingSdkQuery }),
      ...(options.sdkNative === undefined ? { spawnClaudeCodeProcess: options.sdkSpawn ?? refusingSdkSpawn } : {}),
      ...(options.sdkSpawn === undefined ? {} : { spawnClaudeCodeProcess: options.sdkSpawn }),
      ...(options.sdkNative === undefined ? {} : { native: options.sdkNative }),
    },
    ...(options.runtimeSpan === undefined ? {} : { span: options.runtimeSpan }),
    localLight: {
      allowRemoteModels: options.allowRemoteModels ?? false,
      kernelModule: options.modelKernelModule ?? new URL("./refuse-model-kernel.ts", import.meta.url).href,
      ...(options.localLightCache === undefined ? {} : { cache: options.localLightCache }),
    },
  };
}

// A second root on the same database is another replica only when it locks under its own holder tag.
function replicaOf(options: Pick<ServerHarnessOptions, "holder">): Pick<ServicesDeps, "holder"> {
  return options.holder === undefined ? {} : { holder: options.holder };
}

function httpOverridesOf(options: Pick<ServerHarnessOptions, "physicalPeer">): Pick<Parameters<typeof createHttpApp>[0], "physicalPeer"> {
  return options.physicalPeer === undefined ? {} : { physicalPeer: options.physicalPeer };
}

// The record's data slots, as boot hands them to compose; compose reads the users, reports and wire-capture slots
// from the record itself. Each directory exists before the graph starts.
async function directoriesFor(
  env: Env,
  options: Pick<ServerHarnessOptions, "variantDir">,
): Promise<Pick<ServicesDeps, "casDir" | "variantDir" | "importStagingDir" | "stProfileDir"> & Pick<ServerTestHarness, "modelCacheDir">> {
  const paths = {
    casDir: env.ASSETS_DIR,
    variantDir: options.variantDir ?? env.DATA_LAYOUT.variants,
    importStagingDir: env.IMPORT_STAGING_DIR,
    modelCacheDir: env.LOCAL_LIGHT_CACHE_DIR,
    ...(env.ST_PROFILE_DIR === undefined ? {} : { stProfileDir: env.ST_PROFILE_DIR }),
  };
  const composeOwned = [env.USER_RUNTIME_DIR, env.DATA_LAYOUT.reports, env.DATA_LAYOUT.wireCapture, env.DATA_LAYOUT.secrets];
  await Promise.all([...Object.values(paths), ...composeOwned].map((path) => mkdir(path, { recursive: true })));
  return paths;
}

async function closeHarnessGraph(
  http: OwnedHttpRequests | undefined,
  oidc: Awaited<ReturnType<typeof createConfiguredOidc>> | undefined,
  app: ServicesResult | undefined,
  share: ShareGraph | undefined,
): Promise<void> {
  const shareSettled = await Promise.allSettled([share?.[Symbol.asyncDispose]()]);
  const settled = [
    ...shareSettled,
    ...(await Promise.allSettled([http?.[Symbol.asyncDispose](), oidc?.[Symbol.asyncDispose](), app?.[Symbol.asyncDispose]()])),
  ];
  const failures: Error[] = [];
  for (const result of settled) {
    if (result.status === "rejected") {
      failures.push(result.reason instanceof Error ? result.reason : new Error("server harness graph disposal failed", { cause: result.reason }));
    }
  }
  const [only] = failures;
  if (only !== undefined && failures.length === 1) {
    throw only;
  }
  if (failures.length > 1) {
    throw new AggregateError(failures, "server harness graph disposal failed");
  }
}

type HarnessConstruction = Pick<NativeServerTestHarness, "db" | "env" | "clock" | "idSource" | "timers" | "logger" | "rings"> & {
  readonly authConfig: AuthConfig;
  readonly rolePolicy: SessionsRolePolicy;
};

// Boot's own pre-assembly owner step, seeded in every auth mode. A supplied id names an owner an earlier root on the
// same database already seeded.
async function prepareHarnessOwner(
  options: ServerHarnessOptions | UnclaimedServerHarnessOptions,
  {
    wiringDb,
    clock,
    idSource,
    rolePolicy,
    sessionsCrypto,
    logger,
    audit,
    env,
    authConfig,
  }: Pick<HarnessConstruction, "clock" | "idSource" | "rolePolicy" | "logger" | "env" | "authConfig"> &
    Pick<ServicesDeps, "sessionsCrypto" | "audit"> & { readonly wiringDb: ServicesDeps["db"] },
): Promise<Pick<BootOwner, "ownerId">> {
  if (options.ownerId !== undefined) {
    return { ownerId: options.ownerId ?? undefined };
  }
  return await prepareBootOwner({
    db: wiringDb,
    logger,
    audit: audit.log,
    now: clock.now,
    idSource,
    rolePolicy,
    subjectIssuer: subjectIssuerOf(authConfig.mode, env),
    sessionSecret: SESSION_SECRET,
    sessionsCrypto,
    ownerSeed: {},
  });
}

const ACTOR_HANDLE_PREFIX = "actor";

// Both mint verbs resolve an existing handle to its account, so an actor refuses a held handle instead of adopting it.
async function unheldHandle(app: ServicesResult, idSource: ServicesDeps["idSource"], requested: Handle | undefined): Promise<Handle> {
  const handle = requested ?? handleSchema.parse(`${ACTOR_HANDLE_PREFIX}_${idSource.unprefixed()}`);
  const held = await app.sessions.resolveHandle(handle);
  if (held !== null) {
    throw new Error(`server harness: actor handle "${handle}" is already held by ${held}`);
  }
  return handle;
}

interface ActorMint {
  readonly app: ServicesResult;
  readonly idSource: ServicesDeps["idSource"];
  /** The provider this root's sign-in verifies, the issuer an unclaimed actor's login carries with its subject. */
  readonly subjectIssuer: string | null;
}

function claimedActor({ app, idSource }: ActorMint, ownerId: UserId, principalFor: ServerTestHarness["principalFor"]): ServerTestHarness["actor"] {
  return async (spec = {}) => {
    const handle = await unheldHandle(app, idSource, spec.handle);
    const userId = await app.sessions.ensureUser(handle);
    const principal = await principalFor(ownerId);
    const { admin } = app.services;
    if (spec.externalId !== undefined) {
      await admin.linkSsoIdentity({ principal, userId, externalId: spec.externalId });
    }
    // The role policy may already have minted the requested role; the actor's own principal says which it holds.
    if (spec.role !== undefined && (spec.role === "admin") !== isAdmin(await principalFor(userId))) {
      await admin.setRole({ principal, userId, role: spec.role });
    }
    if (spec.enabled === false) {
      await admin.setEnabled({ principal, userId, enabled: false });
    }
    if (spec.password !== undefined) {
      await admin.resetPassword({ principal, userId, password: spec.password });
    }
    return { id: userId, handle };
  };
}

function unclaimedActor({ app, idSource, subjectIssuer }: ActorMint): UnclaimedServerTestHarness["actor"] {
  return async (spec = {}) => {
    const handle = await unheldHandle(app, idSource, spec.handle);
    const externalId = spec.externalId ?? null;
    const provisioned = await app.sessions.provisionIdentity(
      { externalId, externalIssuer: externalId === null ? null : subjectIssuer, handle, groups: [], email: spec.email ?? null },
      { ownerClaimProven: false, requireApproval: spec.enabled === false },
    );
    if (provisioned.outcome !== "provisioned") {
      throw new Error(`server harness: provisionIdentity refused the actor (${provisioned.reason ?? "denied"})`);
    }
    return { id: provisioned.userId, handle };
  };
}

// ensureUser and provisionIdentity both resolve an existing handle to its account and no constraint refuses the
// second caller, so the held-handle check is only sound when one root's mints never interleave.
function serialMints<Spec>(mint: (spec?: Spec) => Promise<ActorAccount>): (spec?: Spec) => Promise<ActorAccount> {
  let tail: Promise<unknown> = Promise.resolve();
  return (spec) => {
    const run = tail.then(() => mint(spec));
    // The chain only orders mints; each caller still receives its own rejection through `run`.
    tail = run.catch(() => undefined);
    return run;
  };
}

function actorFor(
  mint: ActorMint,
  ownerId: UserId | undefined,
  principalFor: ServerTestHarness["principalFor"],
): ServerTestHarness["actor"] | UnclaimedServerTestHarness["actor"] {
  return ownerId === undefined ? serialMints(unclaimedActor(mint)) : serialMints(claimedActor(mint, ownerId, principalFor));
}

async function configuredOidcFor(
  app: ServicesResult,
  {
    db,
    env,
    authConfig,
    clock,
    timers,
    secretsDir,
    logger,
    rings,
  }: Omit<HarnessConstruction, "idSource" | "db"> & Pick<ServicesDeps, "db"> & Pick<ShareGraphOptions, "secretsDir">,
): Promise<(Awaited<ReturnType<typeof createConfiguredOidc>> & { readonly ownerClaimFile: string }) | undefined> {
  if (authConfig.mode !== "oidc") {
    return;
  }
  await using construction = new AsyncDisposableStack();
  const { createConfiguredOidc: assembleOidc } = await import("@orb/server/entry/compose");
  const oidc = construction.use(
    await assembleOidc({
      db,
      logger,
      rings,
      now: clock.now,
      built: app,
      scheduleInterval: timers.interval,
      settings: env,
    }),
  );
  // Boot writes the claim beside the root's other secrets, so it follows a caller's `secretsDir` as sharing does.
  const ownerClaimFile = join(secretsDir, OWNER_CLAIM_URL_FILE_NAME);
  await announceOwnerClaim({
    log: logger,
    sessions: app.sessions,
    ownerId: await app.sessions.getOwnerUserId(),
    ownerClaim: oidc.ownerClaim,
    redirectAllowlist: oidc.redirectAllowlist,
    claimUrlFile: ownerClaimFile,
    inContainer: bindPostureInput(env).inContainer,
  });
  const lifetime = construction.move();
  return {
    ...oidc,
    ownerClaim: removeOwnerClaimFileOnSpend(oidc.ownerClaim, ownerClaimFile, app.newOpaqueId, { logger, traces: rings.traces }),
    ownerClaimFile,
    [Symbol.asyncDispose]: () => lifetime.disposeAsync(),
  };
}

function shareInputsFor(options: ServerHarnessOptions | UnclaimedServerHarnessOptions, inputs: HarnessConstruction, appPort: () => number): ShareGraphOptions {
  // Boot's own bind input over the root's record; the parse already refused every refused bind, so this posture
  // carries none.
  const bind = resolveBindPosture(bindPostureInput(inputs.env));
  // Production binds every interface by design, which a test root on a dev box must never do by accident.
  if (bind.publicBind && options.allowPublicBind !== true) {
    throw new Error(
      `server harness: this record binds ${bind.host ?? "every interface"} publicly; pass allowPublicBind: true for a root that must listen there`,
    );
  }
  return {
    bind,
    appPort,
    logger: inputs.logger,
    traces: inputs.rings.traces,
    relayDir: options.relayDir ?? inputs.env.DATA_LAYOUT.relay,
    secretsDir: options.secretsDir ?? inputs.env.DATA_LAYOUT.secrets,
    now: inputs.clock.now,
    timers: inputs.timers,
    // The harness keeps the physical dial real; the refusing resolver is what keeps names off the network.
    buildConnector: systemConnector,
    relay: options.share?.relay ?? null,
    acme: options.share?.acme ?? null,
    // Sharing's egress keeps the platform fetch behind the refusing resolver, so an unscripted name never resolves.
    networkExecution: networkExecutionOf(options, systemFetch),
    env: inputs.env,
    childEnv: harnessChildEnv,
  };
}

// Production has no door that runs one chosen row, so this one-shot dispatch stays in the kit as timing control: a case
// decides which admitted row runs and when. It calls the production front doors with deps bound to their type.
function workloadsFor(
  app: ServicesResult,
  execution: WorkloadRunnerAssemblyDeps,
  shutdown: AbortSignal,
  startJobs: ServerHarnessOptions["startJobs"],
): Pick<ServerTestHarness, "runAdmittedWorkload" | "tickWorkloadSchedules"> {
  if (startJobs !== false) {
    app.startJobs();
    return {};
  }
  const runAdmittedWorkload: NonNullable<ServerTestHarness["runAdmittedWorkload"]> = async (id, signal) => {
    shutdown.throwIfAborted();
    signal.throwIfAborted();
    const completion = (async (): Promise<void> => {
      // A row that reads as poison is refused below, so a once-only log set of its own loses nothing.
      const row = await loadWorkload(execution.db, { contributions: app.workloadContributions, logger: execution.logger, reportedUnreadable: new Set() }, id);
      if (row === null || row.poison) {
        throw new Error("The admitted workload has no runnable native row");
      }
      await runWorkload(execution, row, AbortSignal.any([signal, shutdown]));
    })();
    app.supervise(`server-harness-workload:${id}`, "workloads.run", { workloadId: id }, () => completion);
    await completion;
  };
  const tickWorkloadSchedulesOnce = async (): Promise<void> => {
    shutdown.throwIfAborted();
    await tickWorkloadSchedules({ db: execution.db, logger: execution.logger, now: execution.now, start: app.services.workloads.start });
  };
  return { runAdmittedWorkload, tickWorkloadSchedules: tickWorkloadSchedulesOnce };
}

type ConfiguredOidc = Awaited<ReturnType<typeof createConfiguredOidc>>;

/** Assemble the production OIDC owner over a built root with `settings`, as boot does for an `oidc` record; the
 *  caller disposes it. A root in another mode reaches the OIDC routes' owners this way. */
export async function configureOidc(
  root: Pick<ServerTestHarness, "db" | "app" | "clock" | "timers" | "logger" | "rings">,
  settings: Parameters<typeof createConfiguredOidc>[0]["settings"],
): Promise<ConfiguredOidc> {
  const { createConfiguredOidc: assembleOidc } = await import("@orb/server/entry/compose");
  return await assembleOidc({
    db: databaseHandle(root.db),
    logger: root.logger,
    rings: root.rings,
    built: root.app,
    now: root.clock.now,
    settings,
    scheduleInterval: root.timers.interval,
  });
}

// A supplied database stays its caller's; a fresh one joins the construction stack.
async function harnessDatabases(
  options: Pick<ServerHarnessOptions, "db" | "buddyDb">,
  construction: AsyncDisposableStack,
): Promise<{ readonly db: Db; readonly buddyDb: BuddyDb }> {
  return {
    db: options.db ?? construction.use(await freshDb()).db,
    buddyDb: options.buddyDb ?? construction.use(await freshBuddyDb()).db,
  };
}

/** Build an owned in-process server graph; a supplied database remains its caller's resource. */
export function createServerHarness(options: NativeServerHarnessOptions): Promise<NativeServerTestHarness>;
export function createServerHarness(options: SuppliedIdHarnessOptions): Promise<SuppliedIdServerTestHarness>;
export function createServerHarness(options: UnclaimedServerHarnessOptions): Promise<UnclaimedServerTestHarness>;
export function createServerHarness(options?: ServerHarnessOptions): Promise<ServerTestHarness>;
export async function createServerHarness(
  options: NativeServerHarnessOptions | SuppliedIdHarnessOptions | ServerHarnessOptions | UnclaimedServerHarnessOptions = {},
): Promise<NativeServerTestHarness | SuppliedIdServerTestHarness | ServerTestHarness | UnclaimedServerTestHarness> {
  await using construction = new AsyncDisposableStack();
  // biome-ignore lint/nursery/useDisposables: native rollback owns this timer until transfer; the missing-directory control proves disposal before adoption.
  let pendingTimers = options.timers;
  construction.defer(() => pendingTimers?.[Symbol.dispose]());
  const rootDir = await mkdtemp(join(options.temporaryParentDir ?? tmpdir(), "orb-server-harness-"));
  construction.defer(() => rm(rootDir, { recursive: true, force: true }));
  const { db, buddyDb } = await harnessDatabases(options, construction);
  const scheduling = harnessScheduling(options, construction);
  const { clock, timers } = scheduling;
  const identity = harnessIdentity(options);
  const { idSource, newOpaqueId } = identity;
  pendingTimers = undefined;
  const random = options.random ?? ((): number => 0.5);
  const env = harnessEnv(options, { rootDir });
  const authConfig: AuthConfig = { ...authConfigFromEnv(env), ...options.authConfig };
  const rolePolicy = createSessionsRolePolicy(env);
  const rings = createObservabilityRings();
  const logger = createLogger(env.LOG_LEVEL, rings.logs);
  let appLifetime: ServicesResult | undefined;
  let httpLifetime: OwnedHttpRequests | undefined;
  let oidcLifetime: Awaited<ReturnType<typeof createConfiguredOidc>> | undefined;
  let shareLifetime: ShareGraph | undefined;
  construction.defer(() => closeHarnessGraph(httpLifetime, oidcLifetime, appLifetime, shareLifetime));
  const { modelCacheDir, ...dataSlots } = await directoriesFor(env, options);
  const inputs: HarnessConstruction = { db, env, clock, idSource, timers, logger, rings, authConfig, rolePolicy };
  const { createHttpApp: assembleHttp, createServices, createShareGraph, SessionsCrypto, UNSUPERVISED_RESTART } = await import("@orb/server/entry/compose");
  const wiringDb = databaseHandle(db);
  const audit = createAuditWiring(wiringDb, idSource, logger);
  const sessionsCrypto = options.sessionsCrypto ?? SessionsCrypto.production();
  const harnessOwner = await prepareHarnessOwner(options, { ...inputs, wiringDb, sessionsCrypto, audit });
  const { ownerId } = harnessOwner;
  const listener = createBinding<Readonly<AddressInfo>>("Share execution requires the server harness native listener");
  const shareInputs = shareInputsFor(options, inputs, () => listener.read().port);
  const { bind, relayDir, secretsDir } = shareInputs;
  const sharing = await createShareGraph(shareInputs);
  shareLifetime = sharing;
  const app = await createServices({
    env,
    logger,
    rings,
    audit,
    hostEnvAllowlist: () => ({ ...noHostEnv(), ...options.hostEnv }),
    childProcessEnv: harnessChildEnv,
    authModeSource: authModeSourceOf(options),
    // The root's record is its whole environment and no launcher fills it, so an owner fallback there is an export.
    ownerFallbackExported: exportsOwnerFallback(options.env ?? {}),
    ...processSlotsOf(options, rootDir, UNSUPERVISED_RESTART),
    authConfig,
    rolePolicy,
    db: wiringDb,
    buddyDb: buddyDatabaseHandle(buddyDb),
    now: clock.now,
    timers,
    buildConnector: systemConnector,
    idSource,
    newOpaqueId,
    serverInstanceId: newOpaqueId(),
    random,
    randomInt: (max) => Math.floor(random() * max),
    ownerId,
    secretBoxKey: options.secretBoxKey ?? null,
    ...replicaOf(options),
    ...(options.showcaseBundles === undefined ? {} : { showcaseBundles: options.showcaseBundles }),
    ...(options.extractorVersions === undefined ? {} : { extractorVersions: options.extractorVersions }),
    sessionSecret: SESSION_SECRET,
    sessionsCrypto,
    ...dataSlots,
    share: sharing.share,
    providerSeams: providerExecutionOf(options),
    pluginExecution: { spawn: options.pluginSpawn ?? refusingPluginSpawn },
    monotonicNow: scheduling.monotonicNow,
    networkExecution: networkExecutionOf(options, options.providerFetch ?? refusingProviderFetch()),
  });
  appLifetime = app;
  // Boot's post-compose account steps, the call the lifecycle makes: the owner `prepareHarnessOwner` minted gets its
  // local-light floor here, a stale embedding space raises its re-index, and orphaned buddy rows are swept.
  const bootRoot = options.bootReindex === false ? { ...app, detachStaleSpaceReindex: (): void => undefined } : app;
  await runPostComposeBoot({ logger, db: bootGrantFor(db), now: clock.now, idSource, composed: bootRoot });
  const manualWorkloadAbort = new AbortController();
  construction.defer(() => manualWorkloadAbort.abort());
  const workloadExecution = {
    db: wiringDb,
    logger,
    traces: rings.traces,
    now: clock.now,
    contributions: app.workloadContributions,
    isBoxOwner: createBoxOwnerRead(app.sessions),
    isAccountEnabled: createResolveUserEnabled(app.sessions),
    audit: audit.log,
    emitEvent: app.workloadEvents.emitWorkloadEvent,
    trackRun: app.workloadEvents.trackWorkloadRun,
    scheduleInterval: timers.interval,
  } satisfies WorkloadRunnerAssemblyDeps;
  const principalFor = createHostPrincipalResolver(app.sessions);
  const credentialsKeyOk = await app.services.credentials.probeKeyDecrypt();
  const configuredOidc = await configuredOidcFor(app, { ...inputs, db: wiringDb, secretsDir });
  oidcLifetime = configuredOidc;
  let closing = false;
  const httpApp = assembleHttp({
    built: app,
    logger,
    rings,
    env,
    ...httpOverridesOf(options),
    authConfig,
    db: wiringDb,
    importStagingDir: env.IMPORT_STAGING_DIR,
    now: clock.now,
    casDir: env.ASSETS_DIR,
    sessionSecret: SESSION_SECRET,
    isShuttingDown: () => closing,
    credentialsKeyOk: () => credentialsKeyOk,
    inContainer: bindPostureInput(env).inContainer,
    relayHosts: sharing.relayHosts,
    shareState: sharing.share.relay.status,
    oidcProviderName: env.OIDC_PROVIDER_NAME,
    ...(oidcLifetime === undefined ? {} : { oidc: oidcLifetime }),
    onOwnerClaimed: () => {
      app.supervise("server-harness-owner-claim", "share.resumeAfterOwnerClaim", {}, async () => {
        getLog(logger).info({ outcome: await app.services.share.resumeAfterOwnerClaim() }, "share owner claim settled");
      });
    },
  });
  // biome-ignore lint/nursery/useDisposables: httpLifetime owns this resource through closeHarnessGraph's share-first teardown; local disposal would close the returned harness.
  const http = createOwnedHttpRequests(httpApp, timers.timeout, bind.host);
  httpLifetime = http;
  const admitRequest = createRequestAdmission(app, logger, authConfig);
  const requestPrincipalFor = async (userId: UserId): Promise<RequestPrincipal> => {
    const admitted = await admitRequest(userId);
    if (admitted === null) {
      throw new Error(`server harness: the request seam refused ${userId}; a disabled or agent account signs in as nobody`);
    }
    return admitted;
  };
  const internalCallerFor: InternalCallerFor = async (userId, signal) => {
    const caller = createCaller(
      app.trpcContext({
        auth: userId === null ? null : await admitRequest(userId),
        sessionId: null,
        // The caller stands for the app's own client, which sends the CSRF header on every request; the HTTP
        // suites own the refusal of a cookie mutation without it.
        csrfHeaderPresent: true,
        clientIp: IN_PROCESS_CLIENT_IP,
      }),
      signal === undefined ? undefined : { signal },
    );
    const guarded = options.refuseUnsettledWrites === true ? settledWriteCaller(caller, app.settleBackground) : caller;
    return options.callerStallMs === undefined ? guarded : stallCaller(guarded, options.callerStallMs);
  };
  const actor = actorFor({ app, idSource, subjectIssuer: subjectIssuerOf(authConfig.mode, env) }, ownerId, principalFor);
  const workloadDriver = workloadsFor(app, workloadExecution, manualWorkloadAbort.signal, options.startJobs);
  const lifetime = construction.move();
  const root = Object.assign(new ComposedServerRoot(app, db, internalCallerFor, http), {
    env,
    logger,
    rings,
    observability: observeRoot(rings),
    idSource,
    ...(ownerId === undefined ? {} : { ownerId }),
    ...(configuredOidc === undefined ? {} : { ownerClaimFile: configuredOidc.ownerClaimFile }),
    principalFor,
    requestPrincipalFor,
    roleClientsFor: async (userId: UserId) => app.runtime.roleClientsFor(await principalFor(userId)),
    actor,
    listen: async (): Promise<Readonly<AddressInfo>> => {
      const address = await http.listen();
      listener.bind(address);
      return address;
    },
    importStagingDir: env.IMPORT_STAGING_DIR,
    stagedImportsOf: (userId: UserId): string => stagedOwnerRoot(env.IMPORT_STAGING_DIR, userId),
    trpcProcedures: new Set(Object.keys(appRouter._def.procedures)),
    modelCacheDir,
    relayDir,
    secretsDir,
    settleBackground: app.settleBackground,
    ...workloadDriver,
    workloadExecution,
    workloadExecutionSignal: options.workloadExecutionSignal,
    settleSharing: sharing.settle,
    async [Symbol.asyncDispose](): Promise<void> {
      closing = true;
      await lifetime.disposeAsync();
    },
  });
  if (scheduling.native) {
    return Object.assign(root, { ownerId: scheduling.ownerId, clock: scheduling.clock, timers: scheduling.timers });
  }
  if ("ids" in identity) {
    return Object.assign(root, { ids: identity.ids, clock: scheduling.clock, timers: scheduling.timers });
  }
  return Object.assign(root, { ownerId: identity.ownerId, clock: scheduling.clock, timers: scheduling.timers });
}
