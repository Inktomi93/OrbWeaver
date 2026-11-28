// The words and the slot of a macro diagnostic, on the message list under a macro field and on the Preview drawer's macro
// readout. A zero-import leaf (type imports only), so a spec's node side reads them without loading the component graph.
//
// A diagnostic names its line and never its column: a text area wraps where the reader typed no line break, so a column
// points at a place the reader cannot find, while a line (ended by a typed break) stays true at every width.

import type { CelEvalErrorCode } from "@orb/kit/cel";
import type { MacroCardField, MacroDiagnostic } from "@orb/kit/macro";

/** The `data-slot` of one diagnostic line. */
export const MACRO_DIAGNOSTIC_SLOT = "macro-diagnostic";

/** The severity as a word, so a line never carries it by colour alone. */
export const MACRO_SEVERITY_WORDS: Record<MacroDiagnostic["severity"], string> = {
  error: "Error",
  warning: "Warning",
};

/** What each diagnostic code, and each CEL refusal code under an `expr-error`, is called in words a person reads. */
const MACRO_DIAGNOSTIC_LABELS: Record<MacroDiagnostic["code"] | CelEvalErrorCode, string> = {
  ["unknown-macro"]: "Unknown macro",
  ["bad-arity"]: "Wrong argument count",
  ["bad-arg-type"]: "Wrong argument type",
  ["unclosed-block"]: "Unclosed block",
  ["budget-exceeded"]: "Too large to render",
  ["expr-error"]: "Expression error",
  ["non-integer-var"]: "Not a whole number",
  ["cel_eval_failed"]: "Expression failed",
  ["cel_cost_exceeded"]: "Expression too costly",
};

/** The label of what a diagnostic flagged: the evaluator's refusal when it carries one, else its code. */
export function macroDiagnosticLabel(entry: { readonly code: MacroDiagnostic["code"]; readonly refusal?: CelEvalErrorCode | undefined }): string {
  return MACRO_DIAGNOSTIC_LABELS[entry.refusal ?? entry.code];
}

/** The card fields a diagnostic can sit in, as a person names them. */
export const MACRO_CARD_FIELD_LABELS: Record<MacroCardField, string> = {
  description: "Description",
  personality: "Personality",
  scenario: "Scenario",
  appearance: "Appearance",
  backstory: "Backstory",
  example: "Example messages",
  systemPrompt: "System prompt",
  postHistory: "Post-history instructions",
  firstMessage: "Greeting",
};

/** What an evaluator refusal says. The evaluator's own message names its internals and can quote the expression. */
const MACRO_REFUSAL_LINES: Record<CelEvalErrorCode, string> = {
  ["cel_eval_failed"]: "{{expr}} failed while it ran, so it renders empty",
  ["cel_cost_exceeded"]: "{{expr}} needs more work than one render allows, so it renders empty",
};

/** One diagnostic's reason in words: the refusal's line when the evaluator refused, else the engine's own message, which
 *  already names its macro. */
function macroDiagnosticMessage(entry: { readonly message: string; readonly refusal?: CelEvalErrorCode | undefined }): string {
  return entry.refusal === undefined ? entry.message : MACRO_REFUSAL_LINES[entry.refusal];
}

/** Where a macro sits in its text: its line. */
export function macroLineWords(line: number): string {
  return `Line ${String(line)}`;
}

/** One line of a diagnostic list: its reason, led by its line when `showsLine`. A text of one line needs no line named. */
export function macroDiagnosticLine(
  entry: { readonly line: number; readonly message: string; readonly refusal?: CelEvalErrorCode | undefined },
  showsLine: boolean,
): string {
  const reason = macroDiagnosticMessage(entry);
  return showsLine ? `${macroLineWords(entry.line)}: ${reason}` : reason;
}
