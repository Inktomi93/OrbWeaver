// The macro field's printed words. A zero-import leaf, so a spec's node side reads them without loading the field.

/** The live line under a macro field that reaches the model: the estimated token count of its value. */
export function macroTokenCountLine(estimate: number): string {
  return `~${String(estimate)} tokens`;
}

/** One line of the list under a macro field that the engine flagged: the call as typed, its place, and the reason. */
export function macroDiagnosticLine(entry: { readonly macro: string; readonly line: number; readonly col: number; readonly message: string }): string {
  return `${entry.macro} at line ${String(entry.line)}, column ${String(entry.col)}: ${entry.message}`;
}
