// The two props a macro field takes from its own text: the helper under it (one list item per macro the engine flags in the text,
// then the caller's own trailing line, a token count) and whether the field is invalid. Every macro field shares them, so a bound
// `MacroField` and a hand-wired `MacroTextarea` list the same diagnostics the same way. The helper is `undefined` when there is
// nothing to say, because `MacroTextarea` renders a helper element for any defined value.
//
// Each entry is its own list item that leads with its severity as a word, so a reader never has to tell a warning from an
// error by colour, and a screen reader hears the entries as separate items. A flagged `error` marks the field invalid.

import { Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";
import { MACRO_DIAGNOSTIC_SLOT, MACRO_SEVERITY_WORDS, macroDiagnosticLine, macroTextDiagnostics } from "#lib";

type FieldCatalog = readonly { readonly name: string }[];

/** @param suggestions - the field's own catalog, so a user macro it offers is not reported unknown. */
export function macroFieldHelper(text: string, suggestions: FieldCatalog, trailing?: ReactNode): ReactElement | undefined {
  const flagged = macroTextDiagnostics(text, suggestions);
  if (flagged.length === 0 && trailing === undefined) {
    return undefined;
  }
  // A text of one line needs no line named.
  const showsLine = text.includes("\n");
  return (
    <>
      {flagged.length === 0 ? null : (
        <Text as="span" flow="block" role="list">
          {flagged.map((entry) => (
            <Text
              key={`${entry.offset}:${entry.message}`}
              as="span"
              flow="block"
              voice="gloss"
              role="listitem"
              tone={entry.severity === "error" ? "destructive" : "warning"}
              data-slot={MACRO_DIAGNOSTIC_SLOT}
              data-severity={entry.severity}
            >
              {`${MACRO_SEVERITY_WORDS[entry.severity]}: ${macroDiagnosticLine(entry, showsLine)}`}
            </Text>
          ))}
        </Text>
      )}
      {trailing}
    </>
  );
}

/** Whether the engine flags an error in `text`; a warning alone leaves the field valid. */
export function macroFieldInvalid(text: string, suggestions: FieldCatalog): boolean {
  return macroTextDiagnostics(text, suggestions).some((entry) => entry.severity === "error");
}
