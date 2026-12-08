import type { SummarizeResult } from "@orb/contracts/providers";
import type { Clock } from "@orb/kit/time";
import type { ChatRequestOn, ChatResult, ChatWire } from "./chat.ts";
import type { StructuredRequest, SummarizeRequest } from "./roles.ts";
import type { InferenceLog } from "./runtime.ts";
import type { NormalizeImageBytes } from "./wire.ts";

/** The chat turn of the backend running a batch, under its own wire's key: the batch sends every item on that wire. */
export type WireChatTurns = { readonly [W in ChatWire]?: (req: ChatRequestOn<W>) => Promise<ChatResult> };

/** What the loop needs from the backend that serves the task. */
export interface SideGenDeps {
  /** The wire's own chat turn. */
  readonly chatTurns: WireChatTurns;
  /** How many items run at once. */
  readonly concurrency: number;
  readonly normalize: NormalizeImageBytes;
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
 *  batch. A wire that imported the role would reach up into the shell, which the layer rule forbids. */
export type RunSideGen = (req: SummarizeRequest | StructuredRequest, deps: SideGenDeps) => Promise<SummarizeResult>;
