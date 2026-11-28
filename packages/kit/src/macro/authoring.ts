// kit/macro/authoring — what the macro engine flags in a text an author is writing, for the message list under an
// editor field. It renders the text once against an empty context and keeps the diagnostics that do not depend on a
// turn: an unknown macro, a wrong argument, an `{{expr}}` that does not parse or spends the CEL budget. An `{{expr}}`
// whose evaluation failed is dropped, because the same failure is what a binding this field cannot see (`chat`, `vars`)
// produces, and the turn will have it.

import { CEL_EVAL_ERROR_CODES } from "#cel";
import { globalMacroRegistry, processMacros } from "./engine.ts";
import type { MacroDiagnostic, MacroRegistry } from "./types.ts";

const [EVAL_FAILED] = CEL_EVAL_ERROR_CODES;

/** The diagnostics for `text` against `registry`, in document order. A macro the registry lacks is an `unknown-macro`
 *  warning, so pass the registry the text will render against (the builtins plus the surface's user macros). */
export function diagnoseMacros(text: string, registry: MacroRegistry = globalMacroRegistry): MacroDiagnostic[] {
  const diagnostics: MacroDiagnostic[] = [];
  processMacros(text, { char: "", user: "", persona: "", scenario: "", env: {}, diagnostics }, registry);
  return diagnostics.filter((diagnostic) => diagnostic.refusal !== EVAL_FAILED);
}
