import type { JSONObject, JSONValue } from "@ai-sdk/provider";
import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ReportedContextFill } from "@orb/contracts/chat";
import type { PromptCacheTtl } from "@orb/contracts/inference";
import type { HistoryRole } from "./chat.ts";
import type { AgentSdkSessionId } from "./identity.ts";
import type { ReportedServedModel } from "./scrubbed.ts";
import type { PART_PROVENANCE_KEY } from "./wire-vocabulary.ts";

/** One turn's explicit-cache plan. One directive covers every marker the turn places (tools, system block, history),
 *  which is how the TTL order holds: a longer-TTL breakpoint must precede any shorter one, and a turn carries a single
 *  ttl. */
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
  readonly turnCue: boolean;
  readonly text: string;
}

/** What a turn's placement wrote: the wire-array patches (index → the message's `cacheControl` option) and the
 *  receipt the runners log. */
export interface CacheMarkerPlacement {
  readonly patches: ReadonlyMap<number, JSONObject>;
  readonly written: CacheWriteReceipt;
}

/** The width a returned vector must have, and whether the model's vectors may be cut down to it. */
export interface VectorFit {
  readonly dims: number;
  readonly mrl: boolean;
}

/** Normalize one outbound image-input buffer for a hosted wire (async: a GIF decode is I/O-bound). */
export type NormalizeImageBytes = (bytes: Uint8Array) => Promise<NormalizedImageBytes>;

/** The image decode seam the normalizer needs: decode, then re-encode as PNG with metadata stripped. Injected as a bare
 *  function so this package imports no image library. */
export type ImageToPng = (bytes: Uint8Array) => Promise<Uint8Array>;

// The agent-sdk arm's facts as the runner reads them, field by field: this producer has no SDK object to parse.
interface AgentSdkTurnReading {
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
  /** The result frame's usage as the runtime sent it, kept whole in the arm's `raw`; null before a result frame. */
  readonly resultUsage: SDKResultMessage["usage"] | null;
}

/** The typed facts the agent-sdk runner accumulates for the `agent-sdk` arm. The served model is the runtime's word,
 *  which reaches the stored generation and the turn's usage, so it carries scrubbed text as every reported usage does. */
export type AgentSdkTurnFacts = ReportedServedModel<AgentSdkTurnReading>;

export interface AnthropicCacheDirective {
  readonly type: typeof EPHEMERAL;
  /** Absent leaves the provider's default TTL. */
  readonly ttl?: PromptCacheTtl | undefined;
}

// Normalized outbound image bytes + the mime to LABEL them with on the wire.
interface NormalizedImageBytes {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
}

export const EPHEMERAL = "ephemeral";

/** One breakpoint a placer writes at most once per request. */
export type BreakpointSlot = 0 | 1;

/** The cache breakpoints one request placed, which the turn's cache receipt counts. Each field is typed to the most
 *  its placer may write, because Anthropic refuses a request past its per-request breakpoint ceiling: a third history
 *  depth or a second system or tool marker fails `tsc` here. */
export interface CacheWriteReceipt {
  readonly requestBlocks: BreakpointSlot;
  /** The history pair: the requested depth and the deeper one two role groups above it. */
  readonly historyDepths: readonly [] | readonly [number] | readonly [number, number];
  readonly systemBlocks: BreakpointSlot;
  /** The tool-list breakpoint: 1 when a cache marker rode the last tool, else 0. */
  readonly toolBlocks: BreakpointSlot;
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
