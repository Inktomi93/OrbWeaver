import type { AgentSdkModel, ModelCatalogEntry, ModelInfoApi, ModelKind, ProviderDef, ResolveTaskParams, Task, UserConnection } from "@orb/contracts/inference";
import type { ModelId, UserCredentialId, UserId } from "@orb/kit/ids";
import type { Mirror } from "./catalog.ts";
import type { ProviderRegistry } from "./registry.ts";

import type { Resolved } from "./resolved.ts";
import type { DetectedServer, EndpointModel, InferenceDeps, SpawnIdentity } from "./runtime.ts";
import type { ScrubbedWarning } from "./scrubbed.ts";

/** The slice of the resolver context detection reads: the per-URL detect cache. */
export interface DetectCache {
  readonly detectedServer: ResolverContext["detectedServer"];
}

/** One resolve's arguments; `T` carries the task the caller asked for through to {@link ResolveOutcome}. */
export type ResolveArgs<T extends Task = Task> = ResolveTaskParams & {
  readonly task: T;
  readonly signal: AbortSignal;
  /** A validated, uncommitted edit. Resolution still verifies the persisted row and its owner. */
  readonly previewConnection?: UserConnection | undefined;
};

// Whose daemon catalog a read names: the owner, the key it lists under, and the row whose sign-in decides that it can.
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
  /** Joins the catalog read running now; the caller's abort stops its wait, and the last waiter's abort ends the read.
   *  `upstreamsOf` also reads that model's per-upstream list once per catalog row. */
  readonly warmOpenRouter: (signal: AbortSignal, upstreamsOf?: ModelId) => Promise<void>;
  /** Fetch a row's model list. `modelProbes` also runs the connection's own model's per-model probes, which can load or wake it. */
  readonly warmEndpoint: (
    connection: UserConnection,
    provider: ProviderDef,
    secret: string | null,
    options: { readonly modelProbes: boolean; readonly signal: AbortSignal },
  ) => Promise<void>;
  /** Joins the warm running for this key; the caller's abort stops its wait, and the last waiter's abort ends the warm. */
  readonly warmAgentSdk: (identity: SpawnIdentity, signal: AbortSignal) => Promise<void>;
  /** The per-URL answer of a detecting row's server probe, stored under `endpointDetectKey` in `contract/catalog-keys.ts`. */
  readonly detectedServer: (baseUrl: string) => Mirror<DetectedServer>;
  /** Warm the detect answer of the row's detection URL (`detectionUrl`); `false` when the server could not be reached to ask. */
  readonly warmDetect: (
    connection: UserConnection,
    provider: ProviderDef,
    detect: { readonly baseUrl: string; readonly secret: string | null },
    signal: AbortSignal,
  ) => Promise<boolean>;
  /** Record that this row reads these mirrors and no others now, so a new answer in any of them tells the row's owner,
   *  whichever read brought it. */
  readonly readsFacts: (connection: Pick<UserConnection, "id" | "ownerId">, mirrors: readonly Pick<Mirror<unknown>, "key">[]) => void;
  /** Run one warm of a row's facts, telling each owner whose facts it changed once when it ends, however many mirrors
   *  took a new answer. */
  readonly oneFactsChange: <T>(warm: () => Promise<T>) => Promise<T>;
}

export interface ResolveOutcome<T extends Task = Task> {
  readonly resolved: Resolved<T>;
  readonly warnings: readonly ScrubbedWarning[];
}
