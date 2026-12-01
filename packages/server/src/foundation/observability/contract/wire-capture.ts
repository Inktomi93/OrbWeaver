import type { ToolCallRecord, TurnAbortReason } from "@orb/contracts/chat";
import type { WireCapture } from "@orb/contracts/debug";
import type { GenerationUsageLeg, ProviderId, ResolvedWarning } from "@orb/contracts/inference";
import type { ChatRunnerEvent } from "@orb/inference";
import type { LookupText } from "@orb/kit/ids";

/** Provider filters remain raw query strings, including names that match no captured provider. */
export interface WireCaptureFilter {
  readonly chatId?: WireCapture["chatId"];
  /** One buddy build step's entries; `runId` alone is a whole build. */
  readonly buddyStep?: WireCapture["buddyStep"];
  readonly providerId?: LookupText<ProviderId> | undefined;
  readonly limit?: number | undefined;
}

/** Arguments remain the raw model text: malformed calls are diagnostic evidence, not parseable input. */
export interface WireToolCall extends Pick<ToolCallRecord, "name"> {
  readonly args: ToolCallRecord["arguments"];
}

/** Diagnostic codes remain raw strings rather than claiming application warning-schema admission. */
export interface WireWarning extends Pick<ResolvedWarning, "message"> {
  readonly code: string;
}

/**
 * Outcome metadata preserves unknown reasons and absent accounting, never parsed reply bodies.
 * Tokens sum all model calls; the output ceiling applies per call, so modelCalls is their denominator.
 */
export interface WireOutcome extends Readonly<Pick<GenerationUsageLeg, "tokensOut" | "maxOutputTokens" | "modelCalls" | "stopReason" | "terminalReason">> {
  /** The room the turn ran in. Absent on a buddy build step, which has no chat and carries `buddyStep` instead. */
  readonly chatId?: NonNullable<WireCapture["chatId"]> | undefined;
  /** The buddy build step the turn ran for (4443). */
  readonly buddyStep?: WireCapture["buddyStep"];
  readonly at: WireCapture["at"];
  readonly model: WireCapture["model"] | null;
  /** Engine lifecycle, not provider termination: a returned but refused generation is still completed. */
  readonly disposition: "completed" | TurnAbortReason;
  readonly finishReason: string | null;
  readonly contentChars: number;
  readonly reasoningChars: number;
  readonly reasoningEffort: string | null;
  readonly toolCalls: readonly WireToolCall[];
  readonly warnings: readonly WireWarning[];
  /** The runner's other events, raw: refusals, billed-model changes, denied tools and the runner's diagnostics. */
  readonly events: readonly ChatRunnerEvent[];
}
