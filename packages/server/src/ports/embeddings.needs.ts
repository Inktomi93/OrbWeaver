// The non-secret facts of one resolved encoder, shared by the embeddings owner and the domains that embed a query
// through it. The call closures take an AbortSignal, so the domain that declares each one types it.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import type { Capability, EncoderIdentityApi, EndpointFeatures, ProviderId, UserConnection, Wire } from "@orb/contracts/inference";
import type { AdmittedFunder, AssetId, CharacterId, ModelId, UserConnectionId, UserId } from "@orb/kit/ids";

/** Every non-secret field that can change vector geometry. */
export interface EmbeddingConnectionFacts {
  readonly connectionId: UserConnectionId;
  readonly providerId: ProviderId;
  readonly model: ModelId;
  readonly capability: Capability;
  readonly api: EncoderIdentityApi;
  readonly wire: Wire;
  readonly baseUrl: string | null;
  readonly features: EndpointFeatures;
  readonly extras: unknown;
  readonly transport: unknown;
}

/** Enumerate non-synthetic character ids; `ownerId` scopes to one owner, omitted/null = all owners. */
export type ListCharacterIds = (ownerId?: UserId | null) => Promise<readonly CharacterId[]>;

/** Enumerate image asset ids; `ownerId` scopes to one owner, omitted/null = all owners. */
export type ListImageAssetIds = (ownerId?: UserId | null) => Promise<readonly AssetId[]>;

// `signal` is the caller's cancel: the resolve can wake a sleeping encoder, so it waits under the caller's signal.
interface ResolveEmbeddingCall<Signal> {
  readonly signal: Signal;
  readonly connectionId?: UserConnectionId | undefined;
  readonly previewConnection?: UserConnection | undefined;
}

// The binding form, and a named connection with its preview: neither can answer `null`.
type NeverNullCall = { readonly connectionId?: undefined } | { readonly connectionId: UserConnectionId; readonly previewConnection: UserConnection };

/** Resolve the owner's encoder for `task` into a connection snapshot. Only an explicit `connectionId` that no longer
 *  resolves answers `null`; the binding form and a previewed connection throw instead, so their snapshot is never
 *  `null`. The snapshot's call closures take an AbortSignal, so each domain types its own connection.
 *
 *  `Signal` is a type parameter because this isomorphic package cannot name `AbortSignal`, and it has no default. */
export interface ResolveEmbeddingConnectionOp<TConnection, Signal> {
  (ownerId: AdmittedFunder, task: EmbeddingTask, call: ResolveEmbeddingCall<Signal> & NeverNullCall): Promise<TConnection>;
  (ownerId: AdmittedFunder, task: EmbeddingTask, call: ResolveEmbeddingCall<Signal>): Promise<TConnection | null>;
}
