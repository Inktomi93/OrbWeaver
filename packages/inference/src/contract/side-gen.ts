import type { SummarizeResult } from "@orb/contracts/providers";
import type { Clock } from "@orb/kit/time";
import type { ChatRequestOn, ChatResult, ChatWire } from "./chat.ts";
import type { StructuredRequest, SummarizeRequest } from "./roles.ts";
import type { InferenceLog } from "./runtime.ts";
import type { NormalizeImageBytes } from "./wire.ts";

/** The chat turn of the backend running a batch, under its own wire's key: the batch sends every item on that wire. */
export type WireChatTurns = { readonly [W in ChatWire]?: (req: ChatRequestOn<W>) => Promise<ChatResult> };

/** What the loop needs from the wire that serves the task. */
interface SideGenWire {
  /** The wire's own chat turn. */
  readonly chatTurns: WireChatTurns;
  readonly normalize: NormalizeImageBytes;
}

/** What the loop runs on: the wire's own parts and the runtime's log and clock. */
export interface SideGenDeps extends SideGenWire {
  readonly log: InferenceLog;
  readonly now: Clock;
}

/** One side-generation item as a chat turn's inputs: its two prompts and its images as URLs or data URLs. */
export interface SideGenItem {
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly images?: readonly string[] | undefined;
}

/** The side-gen role's loop, injected where a wire composes its backend: the wire owns one chat turn, the role owns the
 *  batch. A wire that imported the role would reach up a layer. */
export type RunSideGen = (req: SummarizeRequest | StructuredRequest, wire: SideGenWire) => Promise<SummarizeResult>;

/** The tasks whose items run as side generations: each is a chat turn under the `side-gen` posture. */
export type SideGenTask = "summarize" | "structured";
