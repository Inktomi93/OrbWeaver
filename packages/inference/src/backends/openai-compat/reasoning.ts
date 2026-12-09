// The openai-compat wire's mandatory-reasoning refusal, the cue for the OpenRouter replay the reasoning plan names
// (`plan/reasoning.ts` spells every reasoning field this wire sends; this file only reads the upstream's answer).

import { errorMessage } from "@orb/kit/error-message";

// OpenRouter's refusal of an off on a mandatory endpoint, as its 400 states it (`docs/law/openrouter-api-surface.md`,
// the `or-sonnet55-off` probe line); the recorded reply carries no structured code beside the message. A vendor notice
// is matched as the opening of the error's own message, never as words anywhere in the text, so a refusal that merely
// quotes the phrase (a model named in it, an echoed prompt) is not mistaken for it. The replay that reads this is
// gated on the OpenRouter plan, so the cue is read on no other route.
const MANDATORY_REASONING_NOTICE = "reasoning is mandatory for this endpoint";

/** True when the upstream refusal is a mandatory-reasoning endpoint rejecting an off: the OpenRouter replay's cue. */
export function isMandatoryReasoningRejection(error: unknown): boolean {
  return errorMessage(error).trimStart().toLowerCase().startsWith(MANDATORY_REASONING_NOTICE);
}
