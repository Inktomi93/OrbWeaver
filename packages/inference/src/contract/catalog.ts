import type { AgentSdkModel, ModelCatalogEntry, ModelInfoApi, ModelKind } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import type { CatalogDial } from "./catalog-dial.ts";
import type { ListReportSink, ProviderDiagnostics } from "./diagnostics.ts";
import type { ProviderScrubSet } from "./errors.ts";
import type { EndpointModel, InferenceDeps, InferenceLog, MirrorFetch, MirrorWarm, SnapshotStore, SpawnIdentity } from "./runtime.ts";

export interface DetectArgs {
  readonly scheduleTimeout: ScheduleOp;
  /** The clock a rate limit's `retry-after` reset is read against. */
  readonly now: Clock;
  readonly dial: CatalogDial;
  readonly baseUrl: string;
  readonly secret: string | null;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

export interface EndpointFetchArgs extends DetectArgs, ListReportSink {
  /** The row's folded `features.modelInfoApi`. */
  readonly modelInfoApi?: ModelInfoApi | undefined;
  /** The ONE listed model the per-model probes may ask about (kind, measured width, prefill). Those probes load or
   *  wake a model, so a plain listing (the add flow, diagnostics) sets none; the resolve warm names the
   *  connection's own model. */
  readonly probeModel?: ModelId | undefined;
}

/** The generic OpenAI-shape list as read: each decoded row's own JSON beside the model it lists, in one order. */
interface GenericListing {
  readonly raw: readonly unknown[];
  readonly rows: readonly EndpointModel[];
}

/** What one `modelInfoApi` reader supplies the endpoint catalog: its own list in place of the generic one, or its
 *  server's native facts beside the generic list's rows; and, for a listed model the list left unprobed, that model's
 *  own facts. With no `probe`, the list states all a model has. */
export type ModelInfoReader = (
  | { readonly list: (args: EndpointFetchArgs) => Promise<EndpointModel[]> }
  | { readonly beside: (args: EndpointFetchArgs, listed: GenericListing) => Promise<EndpointModel[]> }
) & {
  readonly probe?: ((args: EndpointFetchArgs, row: EndpointModel) => Promise<Partial<EndpointModel>>) | undefined;
};

export interface CatalogListingDeps {
  readonly scheduleTimeout: InferenceDeps["scheduleTimeout"];
  readonly now: InferenceDeps["now"];
  readonly resolveCredential: InferenceDeps["resolveCredential"];
  readonly fetch: typeof fetch;
  /** Where a failed native model-info read is reported; it never fails the list. */
  readonly warn: InferenceLog["warn"];
  readonly warmOpenRouter: (signal: AbortSignal) => Promise<MirrorWarm<ModelCatalogEntry[], ModelKind>>;
  /** The daemon catalog under one user's key, asked live every time and held for later resolves; absent when the wire
   *  is not built. */
  readonly listAgentSdk: ((identity: SpawnIdentity, signal: AbortSignal) => Promise<MirrorWarm<AgentSdkModel[]>>) | undefined;
  readonly listModels: ProviderDiagnostics["listModels"];
}

export interface MirrorDeps {
  readonly now: Clock;
  /** The fetch a warm's dial is minted on. */
  readonly fetch: typeof fetch;
  readonly snapshotStore: SnapshotStore;
  readonly addSpanEvent?: InferenceDeps["addSpanEvent"];
  readonly warn: InferenceLog["warn"];
  /** A mirror took an answer whose content differs from the one it held: a fetch or an amend. A snapshot load, a re-fetch
   *  of the same answer and an invalidate never call it, so it fires only on new facts, whoever's read brought them. The
   *  mirror waits for it, so the read that brought the answer returns after its readers were told. */
  readonly onRevised: (key: string) => Promise<void>;
}

export interface Mirror<T, Missing = unknown> {
  /** The snapshot key, and the name {@link MirrorDeps.onRevised} reports this mirror by. */
  readonly key: string;
  readonly get: () => T | null;
  /** Warm when cold: the snapshot first, then `fetch`; persists a fresh `complete` fetch. A `partial` fetch is
   *  handed back as `ok: false` with its value, and the held value and the stored snapshot stay as they were.
   *  Returns the mirror's value after the attempt, or why the live fetch failed, scrubbed of `secrets` (the ones
   *  `fetch` dials with). Never a throw: the resolve path degrades on `ok: false`, and the model-list read reports
   *  the reason. A warm that coalesces onto one in flight shares that warm's answer, reason included. `current` says
   *  whether the credential `fetch` dialed with is still the one its key holds; a complete fetch it denies is handed to
   *  the read that asked and never held or stored. `signal` is the warm's own cancel: the mirror mints `fetch`'s
   *  {@link CatalogDial} on it, and the readers dial only through a dial, so the cancel it judges is the one the dial
   *  obeys: a failure it caused is handed back and never held, and the next warm dials again on a cold mirror. */
  readonly warm: (
    signal: AbortSignal,
    fetch: (dial: CatalogDial) => Promise<MirrorFetch<T, Missing>>,
    secrets: ProviderScrubSet,
    current?: () => Promise<boolean>,
  ) => Promise<MirrorWarm<T, Missing>>;
  /** The first half of a warm and nothing more: a cold mirror loads the persisted snapshot, and nothing is dialed. A read
   *  that must not wait on a host still sees what the next warm would read first. `null` when nothing is held. */
  readonly hydrate: () => Promise<T | null>;
  /** Rewrite the held value in place, in memory and in the snapshot, keeping its fetch time: facts learned about it
   *  after the fetch (one model's own probes). A cold mirror, or one invalidated meanwhile, keeps nothing. */
  readonly amend: (update: (value: T) => T) => Promise<void>;
  /** Drop the in-memory copy AND skip the snapshot on the next warm — `catalogs.refresh` (a forced live fetch). */
  readonly invalidate: () => void;
}
