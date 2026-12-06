import type { JSONObject, JSONValue } from "@ai-sdk/provider";
import type { ReportedContextFill } from "@orb/contracts/chat";
import type { PromptCacheTtl } from "@orb/contracts/inference";
import type { HistoryRole } from "./chat.ts";
import type { AgentSdkSessionId } from "./identity.ts";
import type { PART_PROVENANCE_KEY } from "./wire-vocabulary.ts";

/** The openrouter routing-prefs slice this pin reads/writes. The full block is validated by the transport's
 *  own zod schema at the call site; this is the structural minimum the pin needs. */
export interface OpenRouterRouting {
  readonly order?: readonly string[] | undefined;
  readonly allow_fallbacks?: boolean | undefined;
  readonly [key: string]: unknown;
}

/** One turn's explicit-cache plan. ONE directive for every marker the turn places — tools, system block,
 *  history — which is how the TTL ORDER rule holds (a longer-TTL breakpoint must precede any shorter one, so a
 *  1h marker may never follow a 5m one): a turn carries a single ttl, so the order cannot be violated. */
export interface ExplicitCachePlan {
  readonly directive: AnthropicCacheDirective;
  /** Mark the static system block. */
  readonly cacheSystem: boolean;
  /** The history depth the placer resolves: max(the request's depth, the user's minimum); `undefined` ⇒ no
   *  history breakpoint (the request carried none). */
  readonly historyDepth: number | undefined;
}

/** One delivered wire row as the marker placer reads it: the depth axis inputs plus the prose it estimates. */
export interface CacheMarkerRow {
  readonly role: HistoryRole;
  readonly toolExchange: boolean;
  readonly text: string;
}

/** What a turn's placement wrote: the wire-array patches (index → the message's `cacheControl` option) and the
 *  receipt counts the runners log. */
export interface CacheMarkerPlacement {
  readonly patches: ReadonlyMap<number, JSONObject>;
  readonly historyDepths: readonly number[];
  readonly systemBlocks: number;
}

/** The width a returned vector must have, and whether the model's vectors may be cut down to it. */
export interface VectorFit {
  readonly dims: number;
  readonly mrl: boolean;
}

/** Normalize one outbound image-input buffer for a hosted wire (async: a GIF decode is I/O-bound). */
export type NormalizeImageBytes = (bytes: Uint8Array) => Promise<NormalizedImageBytes>;

/** The sharp seam this normalizer needs: decode → re-encode PNG (metadata stripped). Injected as a bare
 *  function so `backends/wire` never imports `infra/image` (a sibling infra module) — the strategy-isolation
 *  seam. Compose binds `imageAdapter.transform(bytes, { format: 'png' })`. */
export type ImageToPng = (bytes: Uint8Array) => Promise<Uint8Array>;

/** The typed facts the agent-sdk runner accumulates for the `claude-sub` arm. An interface rather than a bag
 *  because this producer has no SDK object to parse — the frames were already read field by field. */
export interface AgentSdkTurnFacts {
  readonly cacheCreation5mTokens: number | null;
  readonly cacheCreation1hTokens: number | null;
  readonly webSearchRequests: number;
  readonly warmSpareClaimed: boolean | null;
  readonly sdkSessionId: AgentSdkSessionId | null;
  readonly servedModel: string | null;
  readonly durationApiMs: number | null;
  readonly numTurns: number;
  readonly outputCapReached: boolean;
  /** The runtime's context-usage probe answer, or null when it answered nothing. */
  readonly contextFill: ReportedContextFill | null;
}

export interface AnthropicCacheDirective {
  readonly type: typeof EPHEMERAL;
  /** Absent leaves the provider's default TTL. */
  readonly ttl?: PromptCacheTtl | undefined;
}

/** Normalized outbound image bytes + the mime to LABEL them with on the wire. */
interface NormalizedImageBytes {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
}

export const EPHEMERAL = "ephemeral";

/** The cache breakpoints one request placed, which the turn's cache receipt counts. */
export interface CacheWriteReceipt {
  readonly requestBlocks: number;
  readonly historyDepths: readonly number[];
  readonly systemBlocks: number;
  /** The tool-list breakpoint: 1 when a cache marker rode the last tool, else 0. A breakpoint nobody counts is a cache
   *  write nobody can audit, and the vendor's per-request breakpoint budget is small. */
  readonly toolBlocks: number;
}

/** A JSON value that is an object: the SDK's own option and metadata values narrowed for a key read. */
export function isJsonObject(value: JSONValue | undefined): value is JSONObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The members the router frames (`backends/openai-compat/router-frames.ts`) file under the router's metadata key: the
 *  replayable details on a reasoning or tool-call part, the upstream vendor on the finish. */
export interface RouterFramesBag {
  readonly [PART_PROVENANCE_KEY.reasoningDetails]?: JSONValue[];
  readonly provider?: string;
}

/** How one router is asked to echo the body it forwarded upstream, and where it answers
 *  (`backends/wire/upstream-echo.ts` holds the rows). */
export interface EchoSpelling {
  /** The body path whose value `true` asks for the echo. */
  readonly ask: readonly [string, ...string[]];
  /** The path, in the stream's first data frame, that holds the forwarded body. */
  readonly answer: readonly [string, ...string[]];
}
