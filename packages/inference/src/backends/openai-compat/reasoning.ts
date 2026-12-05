// The openai-compat wire's mandatory-reasoning refusal, the cue for the OpenRouter replay the reasoning plan names
// (`plan/reasoning.ts` spells every reasoning field this wire sends; this file only reads the upstream's answer).

import { errorMessage } from "@orb/kit/error-message";
import { extractHttpErrorDiagnostic } from "../http/error-classify.ts";
import { NO_PROVIDER_SECRETS } from "../http/sanitize.ts";

const MANDATORY_REASONING_RE = /reasoning is mandatory/iu;

/** True when the upstream refusal is a mandatory-reasoning endpoint rejecting an off: the OpenRouter replay's cue.
 *  The peeled strings never leave this function (no scrub sink). */
export function isMandatoryReasoningRejection(error: unknown): boolean {
  const diag = extractHttpErrorDiagnostic(error, NO_PROVIDER_SECRETS);
  return MANDATORY_REASONING_RE.test(`${diag.body ?? ""} ${diag.cause ?? ""} ${errorMessage(error)}`);
}
