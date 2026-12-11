import type { BuddyStepRef, CachePolicy, ChatApi, ModelListing, ProviderId, ResolvedWarning, TokenPricing, Wire } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";
import type { ChatId, IdSource, InferenceTurnId } from "@orb/kit/ids";
import type { RandomSource } from "@orb/kit/macro";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import type { WrapFetchArgs } from "#backends/language-model";
import type { WireCaptureScope, WireCaptureSink } from "#src/contract/backend.ts";
import type { RowQuery } from "#src/contract/capability.ts";
import type { ModelsDial } from "#src/contract/diagnostics.ts";
import type { WitnessLog } from "#src/contract/http.ts";
import type { ResolvedOn } from "#src/contract/resolved.ts";
import type { AddSpanEvent, EndpointModel, InferenceDeps, InferenceLog } from "#src/contract/runtime.ts";
import type { RunSideGen } from "#src/contract/side-gen.ts";

/** The wire id this backend serves; the chat api it speaks is the same string. */
export const ANTHROPIC_WIRE = WIRE.anthropicMessages satisfies Wire;

export interface AnthropicChatDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly now: Clock;
  readonly random: RandomSource;
  readonly log: InferenceLog;
  readonly addSpanEvent?: AddSpanEvent | undefined;
  readonly transport: AnthropicTransportDeps;
  /** What this backend has already logged as unmodelled, so one route and key logs once however many turns repeat it. */
  readonly loggedWitnesses: WitnessLog;
  /** The curated price of a model on a route, for a usage row the API bills to a model the turn did not name. */
  readonly routePricing: RoutePricing;
}

// The curated price a (model, route) pair states, when any row states one.
type RoutePricing = (query: RowQuery) => TokenPricing | undefined;

export interface AnthropicBackendDeps {
  /** The catalog's Anthropic list, injected for the same reason as the side-gen loop: the wire composes, it does not
   *  reach up. */
  readonly fetchAnthropicModels: (dial: ModelsDial, fetchImpl: typeof fetch) => Promise<EndpointModel[]>;
  readonly listAnthropicModels: (dial: ModelsDial, fetchImpl: typeof fetch, provider: ProviderId) => Promise<ModelListing>;
  /** The side-gen loop, injected at the composition root; this wire composes its parts. */
  readonly runSideGen: RunSideGen;
  readonly routePricing: RoutePricing;
  readonly now: Clock;
  readonly random: RandomSource;
  readonly ids: IdSource;
  readonly scheduleTimeout: InferenceDeps["scheduleTimeout"];
  readonly log: InferenceDeps["log"];
  readonly addSpanEvent?: AddSpanEvent | undefined;
  readonly fetch: typeof fetch;
  readonly captureWire?: InferenceDeps["captureWire"];
  readonly captureWireScope?: WireCaptureScope | undefined;
  readonly captureWireReply?: InferenceDeps["captureWireReply"];
  readonly imageToPng?: InferenceDeps["imageToPng"];
}

export interface AnthropicTransportDeps {
  readonly fetch: typeof fetch;
  readonly ids: IdSource;
  readonly captureWire?: WireCaptureSink | undefined;
  readonly captureWireScope?: WireCaptureScope | undefined;
  /** Tap the reply bytes onto the capture entry too — the process-tier opt-in, off by default. */
  readonly captureWireReply?: boolean | undefined;
}

export interface AnthropicCall {
  readonly connection: ResolvedOn<"anthropic-messages">;
  readonly deps: AnthropicTransportDeps;
  readonly label: string;
  readonly api: ChatApi;
  readonly chatId?: ChatId | undefined;
  /** The buddy build step this call serves; every send copies it onto the capture entry. */
  readonly buddyStep?: BuddyStepRef | undefined;
  /** The turn this call serves, which a capture scope counts once however many sends the turn makes. */
  readonly turnId?: InferenceTurnId | undefined;
  /** The planned `output_config.format` schema. The SDK re-sanitizes that schema on its own (it drops `minItems` and
   *  `pattern`, which Anthropic takes, and turns `oneOf` into `anyOf`), so the planned one is put back after it. */
  readonly plannedSchema?: Record<string, unknown> | undefined;
  /** The reply as the SDK reads it: the translator that withholds the stream events the SDK cannot model. */
  readonly translateResponse?: WrapFetchArgs["translateResponse"];
  /** The resolved cache policy. Its replay arm rides OpenRouter's replay headers when the row points at OpenRouter. */
  readonly cachePolicy?: CachePolicy | undefined;
  /** The knobs the SDK does not model, the server's own sampler envelope among them, as the plan spelled them; the user's
   *  own body merges over them. */
  readonly samplerBody: Readonly<Record<string, unknown>>;
  /** The turn's warnings sink; the user's own body reports a wire-owned key it drops here. */
  readonly warnings: ResolvedWarning[];
}
