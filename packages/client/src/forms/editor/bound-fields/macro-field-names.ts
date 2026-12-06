// The macro field's printed words. A leaf that imports only the import-free estimate mark, so a spec's node side reads them
// without loading the field.

import { markEstimate } from "#src/lib/estimate-mark.ts";

/** The live line under a macro field that reaches the model: the estimated token count of its value. */
export function macroTokenCountLine(estimate: number): string {
  return markEstimate(`${String(estimate)} tokens`, true);
}
