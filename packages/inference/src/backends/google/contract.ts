import type { BuddyStepRef, ModelCatalogEntry, ProviderId } from "@orb/contracts/inference";
import type { ChatId, InferenceTurnId } from "@orb/kit/ids";
import type { ScrubbedListing, ScrubbedText, ScrubbedWarning } from "#contract";
import type { Backend, WireCaptureScope } from "#src/contract/backend.ts";
import type { ModelsDial } from "#src/contract/diagnostics.ts";
import type { CallApi } from "#src/contract/http.ts";
import type { ResolvedOn } from "#src/contract/resolved.ts";
import type { InferenceDeps } from "#src/contract/runtime.ts";
import type { RunSideGen } from "#src/contract/side-gen.ts";

export interface GoogleBackendDeps {
  /** The catalog's Google listing, injected for the same reason as the side-gen loop: the wire composes, it does not
   *  reach up. */
  readonly fetchGoogleModels: (dial: ModelsDial, fetchImpl: typeof fetch, provider: ProviderId) => Promise<ModelCatalogEntry[]>;
  readonly listGoogleModels: (dial: ModelsDial, fetchImpl: typeof fetch, provider: ProviderId) => Promise<ScrubbedListing>;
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
  readonly connection: ResolvedOn<"google-generative-ai">;
  readonly deps: GoogleBackendDeps;
  readonly label: ScrubbedText;
  readonly api: CallApi;
  readonly chatId?: ChatId | undefined;
  /** The buddy build step this call serves; every send copies it onto the capture entry. */
  readonly buddyStep?: BuddyStepRef | undefined;
  /** The turn this call serves, which a capture scope counts once however many sends the turn makes. */
  readonly turnId?: InferenceTurnId | undefined;
  /** The logprob depth the funnel granted this turn (`ResolvedChatKnobs.logprobs`); absent on every call that asks none. */
  readonly logprobs?: number | undefined;
  /** The call's warnings sink: the user's own body (D311) reports here each key the app owns that it dropped. */
  readonly warnings: ScrubbedWarning[];
}

export type GoogleBackend = Backend<"google-generative-ai">;
