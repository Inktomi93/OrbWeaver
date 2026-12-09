// The words the chat's context readouts, the connection page and a dropped-setting notice share, so one thing is
// named one way wherever it is stated. Pure and barrel-free: a spec reads them without the component graph.

import type { UnmeasuredCause } from "@orb/contracts/inference";
import type { TokenCountMechanism } from "@orb/kit/tokens";

/** The preset knob that sets how much context a chat runs. Every sentence that names it reads this. */
export const MAX_CONTEXT_NAME = "Max context tokens";

/** The preset knob that caps a reply. Every sentence that names it reads this. */
export const MAX_OUTPUT_NAME = "Max output tokens";

/** What each way of counting tokens is called, said where a count is shown. Total over the mechanisms, so a new one fails
 *  `tsc` until it has words. A tokenizer measures only the history; the system prompt and every other source stay estimates. */
interface TokenCountWords {
  /** The tag beside a figure on the divider and the value of the explain row. */
  readonly label: string;
  /** The Preview tab's line on how its figures were counted. */
  readonly gloss: string;
  /** The explain row's line on how this connection counts. */
  readonly note: string;
}

export const TOKEN_COUNT_WORDS: Readonly<Record<TokenCountMechanism, TokenCountWords>> = {
  endpoint: {
    label: "history measured",
    gloss: "The history is counted by this connection's tokenizer. Every other source is an estimate.",
    note: "This connection answers a tokenize request, so history counts come from the model's own tokenizer.",
  },
  "quad-chars": {
    label: "estimated",
    gloss: "These counts are estimates, about four characters to a token. This connection has no tokenizer to measure them with.",
    note: "This connection has no tokenizer to ask, so history counts are estimates of about four characters to a token.",
  },
};

/** Why a connection cannot measure its tokens, in the words the explain row appends to the estimate's note. Total over the
 *  causes, so a new one fails `tsc` until it has words. */
export const UNMEASURED_CAUSE_WORDS: Readonly<Record<UnmeasuredCause, string>> = {
  "no-tokenize-endpoint": "its server states no tokenize endpoint",
  "no-server-url": "it has no server URL to ask",
};

/** The tag beside a context figure the provider's runtime counted itself, where every other figure is the fit's own count. */
export const REPORTED_CONTEXT_FILL_LABEL = "reported by Claude";
