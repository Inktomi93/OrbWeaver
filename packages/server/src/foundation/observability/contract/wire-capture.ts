import type { WireCapture, WireOutcomeRow } from "@orb/contracts/debug";
import type { ProviderId } from "@orb/contracts/inference";
import type { ChatRunnerEvent } from "@orb/inference";
import type { LookupText } from "@orb/kit/ids";

/** Provider filters remain raw query strings, including names that match no captured provider. */
export interface WireCaptureFilter {
  readonly chatId?: WireCapture["chatId"];
  readonly providerId?: LookupText<ProviderId> | undefined;
  readonly limit?: number | undefined;
}

export type WireToolCall = WireOutcomeRow["toolCalls"][number];

export type WireWarning = WireOutcomeRow["warnings"][number];

/** The outcome ring's row: the wire row of `@orb/contracts/debug`, with the runner events still typed as the runner's. */
export interface WireOutcome extends Omit<WireOutcomeRow, "events"> {
  readonly events: readonly ChatRunnerEvent[];
}
