import type { BuddyStepRef, ModelCatalogEntry, ModelListing, ProviderId, ResolvedWarning } from "@orb/contracts/inference";
import type { ChatId } from "@orb/kit/ids";
import type { ProviderBackend, WireCaptureScope } from "./backend.ts";
import type { ModelsDial } from "./diagnostics.ts";
import type { Resolved } from "./resolved.ts";
import type { InferenceDeps } from "./runtime.ts";
import type { RunSideGen } from "./side-generation.ts";

export interface GoogleBackendDeps {
  /** The catalog's Google listing, injected for the same reason as the side-gen loop: the wire composes, it does not
   *  reach up. */
  readonly fetchGoogleModels: (dial: ModelsDial, fetchImpl: typeof fetch, provider: ProviderId) => Promise<ModelCatalogEntry[]>;
  readonly listGoogleModels: (dial: ModelsDial, fetchImpl: typeof fetch, provider: ProviderId) => Promise<ModelListing>;
  /** The side-gen loop, injected at the composition root; this wire composes its parts. */
  readonly runSideGen: RunSideGen;
  readonly now: InferenceDeps["now"];
  readonly random: InferenceDeps["random"];
  readonly ids: InferenceDeps["ids"];
  readonly scheduleTimeout: InferenceDeps["scheduleTimeout"];
  readonly log: InferenceDeps["log"];
  readonly addSpanEvent?: InferenceDeps["addSpanEvent"];
  readonly fetch: typeof fetch;
  readonly captureWire?: InferenceDeps["captureWire"];
  readonly captureWireScope?: WireCaptureScope | undefined;
  readonly captureWireReply?: InferenceDeps["captureWireReply"];
  readonly imageToPng?: InferenceDeps["imageToPng"];
}

export interface GoogleCall {
  readonly connection: Resolved;
  readonly deps: GoogleBackendDeps;
  readonly label: string;
  readonly api: string;
  readonly chatId?: ChatId | undefined;
  /** The buddy build step this call serves; every send copies it onto the capture entry. */
  readonly buddyStep?: BuddyStepRef | undefined;
  /** The turn this call serves, which a capture scope counts once however many sends the turn makes. */
  readonly turnId?: string | undefined;
  /** The logprob depth the funnel granted this turn (`ResolvedChatKnobs.logprobs`); absent on every call that asks none. */
  readonly logprobs?: number | undefined;
  /** Where the user's own body (D311), which every request carries, drops a belt-owned key loudly. */
  readonly warnings: ResolvedWarning[];
}

export type GoogleBackend = {
  readonly [K in "wire" | "runChatTurn" | "summarize" | "structured" | "embed" | "imageEmbed" | "generateImage" | "probe" | "listModels"]: NonNullable<
    ProviderBackend[K]
  >;
};
