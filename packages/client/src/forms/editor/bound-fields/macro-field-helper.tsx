// The helper under a macro field: one line per macro the engine flags in the field's text, then the caller's own trailing
// line (a token count). Every macro field shares it, so a bound `MacroField` and a hand-wired `MacroTextarea` list the same
// diagnostics the same way. It returns `undefined` when there is nothing to say, because `MacroTextarea` renders a helper
// element for any defined value.

import { Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";
import { MACRO_DIAGNOSTIC_SLOT, macroDiagnosticLine, macroTextDiagnostics } from "#lib";

/** @param suggestions - the field's own catalog, so a user macro it offers is not reported unknown. */
export function macroFieldHelper(text: string, suggestions: readonly { readonly name: string }[], trailing?: ReactNode): ReactElement | undefined {
  const flagged = macroTextDiagnostics(text, suggestions);
  if (flagged.length === 0 && trailing === undefined) {
    return undefined;
  }
  return (
    <>
      {flagged.map((entry) => (
        <Text
          key={`${entry.line}:${entry.col}:${entry.message}`}
          as="span"
          flow="block"
          voice="gloss"
          tone={entry.severity === "error" ? "destructive" : "warning"}
          data-slot={MACRO_DIAGNOSTIC_SLOT}
          data-severity={entry.severity}
        >
          {macroDiagnosticLine(entry)}
        </Text>
      ))}
      {trailing}
    </>
  );
}
