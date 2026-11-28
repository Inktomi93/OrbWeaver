// The words and the slot of a macro diagnostic line, on the message list under a macro field and on the Preview
// drawer's macro readout. A zero-import leaf, so a spec's node side reads them without loading the component graph.

/** The `data-slot` of one diagnostic line. */
export const MACRO_DIAGNOSTIC_SLOT = "macro-diagnostic";

/** Where a macro sits in its text. */
export function macroPositionWords(line: number, col: number): string {
  return `at line ${String(line)}, column ${String(col)}`;
}

/** One line of the list under a macro field: the call as typed, its place, and the engine's reason. */
export function macroDiagnosticLine(entry: { readonly macro: string; readonly line: number; readonly col: number; readonly message: string }): string {
  return `${entry.macro} ${macroPositionWords(entry.line, entry.col)}: ${entry.message}`;
}
