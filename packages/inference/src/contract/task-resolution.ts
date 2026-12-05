import type {
  AgentSdkModel,
  ModelCatalogEntry,
  ModelInfoApi,
  ModelKind,
  ProviderDef,
  ResolvedWarning,
  ResolveTaskParams,
  Task,
  UserConnection,
} from "@orb/contracts/inference";
import type { UserCredentialId, UserId } from "@orb/kit/ids";
import type { Mirror } from "./catalog.ts";
import type { ProviderRegistry } from "./registry.ts";

import type { Resolved } from "./resolved.ts";
import type { DetectedServer, EndpointModel, InferenceDeps, SpawnIdentity } from "./runtime.ts";

/** The slice of the resolver context detection reads: the per-URL detect cache. */
export interface DetectCache {
  readonly detectedServer: ResolverContext["detectedServer"];
}

/** How far a facts read reaches a server: `held` only the facts already held (nothing is dialed), `list` the model
 *  list and the reads that load no model (no per-model probe), `full` every warm a turn runs. */
const FACTS_REACHES = ["held", "list", "full"] as const;
export type FactsReach = (typeof FACTS_REACHES)[number];

/** One resolve's arguments; `T` carries the task the caller asked for through to {@link ResolveOutcome}. */
export type ResolveArgs<T extends Task = Task> = ResolveTaskParams & {
  readonly task: T;
  readonly signal: AbortSignal;
  /** A validated, uncommitted edit. Resolution still verifies the persisted row and its owner. */
  readonly previewConnection?: UserConnection | undefined;
  /** Read only the server facts already held, in memory or in the persisted snapshot, and dial nothing. For a read-only
   *  question asked before the user commits (the change preview): a host that does not answer must not hold it. A fact
   *  never persisted degrades to the stated and curated facts. It outranks `listFacts`. */
  readonly cachedFacts?: boolean | undefined;
  /** Fetch the model list and the reads that load no model, never a per-model probe. The add flow asks what a server
   *  states about a model it was just given, and a probe could load or wake that model. */
  readonly listFacts?: boolean | undefined;
};

/** Whose daemon catalog a read names: the owner, the key it lists under, and the row whose sign-in decides that it can. */
interface AgentSdkCatalogTenant {
  readonly ownerId: UserId;
  readonly provider: ProviderDef;
  readonly credentialId: UserCredentialId | null;
}

/** Everything the resolver reads that is not a dep: the registry + the catalog mirrors + the warms. */
export interface ResolverContext {
  readonly deps: InferenceDeps;
  readonly registry: ProviderRegistry;
  readonly openRouterCatalog: Mirror<ModelCatalogEntry[], ModelKind>;
  /** The endpoint mirror for one (URL × reader) — a reader's facts never leak into another reader's rows. */
  readonly endpointModels: (baseUrl: string, modelInfoApi: ModelInfoApi | undefined, tenant: string | null) => Mirror<EndpointModel[]>;
  /** The daemon catalog one owner's key lists (D372); `undefined` for a row with no key, or one whose sign-in the
   *  agent-sdk wire refuses, which no spawn can list under. */
  readonly agentSdkCatalog: (tenant: AgentSdkCatalogTenant) => Mirror<AgentSdkModel[]> | undefined;
  readonly warmOpenRouter: () => Promise<void>;
  /** Fetch a row's model list. `modelProbes` also runs the connection's own model's per-model probes, which can load or wake it. */
  readonly warmEndpoint: (
    connection: UserConnection,
    provider: ProviderDef,
    secret: string | null,
    options: { readonly modelProbes: boolean },
  ) => Promise<void>;
  readonly warmAgentSdk: (identity: SpawnIdentity) => Promise<void>;
  /** The per-URL answer of a detecting row's server probe, stored under `endpointDetectKey` in `catalog/keys.ts`. */
  readonly detectedServer: (baseUrl: string) => Mirror<DetectedServer>;
  /** Warm the detect answer; `false` when the server could not be reached to ask. */
  readonly warmDetect: (connection: UserConnection, provider: ProviderDef, secret: string | null) => Promise<boolean>;
}

export interface ResolveOutcome<T extends Task = Task> {
  readonly resolved: Resolved<T>;
  readonly warnings: readonly ResolvedWarning[];
}
