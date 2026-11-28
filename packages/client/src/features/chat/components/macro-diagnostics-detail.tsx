// The macro-diagnostics readout of the Preview tab's Diagnostics drawer: each macro the engine flagged while the
// prompt rendered (an unknown macro, a wrong argument, an `{{expr}}` that failed or spent its CEL budget), with the
// card whose text carried it. It answers "why did that text vanish", which the rendered prompt cannot.
// Host-only by inheritance: it renders the `AssembleTrace` the host-gated `previewAssembly` read returned.

import type { AssembleMacroDiagnostic } from "@orb/contracts/chat";
import { Badge } from "@orb/ui/badge";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { CHARACTER_FACET_LABELS, MACRO_DIAGNOSTIC_SLOT, MACRO_SEVERITY_WORDS, macroDiagnosticLabel, macroDiagnosticLine } from "#lib";

// The text a diagnostic came from is not on screen here, so a bare reason leaves "where?" unanswered; the field's own list names the line only for a multi-line text it can see.
const SHOWS_LINE = true;

/** `undefined` ⇒ the assembly flagged nothing, and the section is omitted. */
export function MacroDiagnosticsDetail({ diagnostics }: { readonly diagnostics: readonly AssembleMacroDiagnostic[] | undefined }): ReactElement | null {
  if (diagnostics === undefined || diagnostics.length === 0) {
    return null;
  }
  return (
    <Section heading={<Text voice="kicker">{`Macro diagnostics (${diagnostics.length})`}</Text>}>
      <Stack gap="field">
        {diagnostics.map((diagnostic) => (
          <Stack
            key={`${diagnostic.source}:${diagnostic.field ?? ""}:${diagnostic.code}:${diagnostic.span.offset}:${diagnostic.message}`}
            gap="row"
            data-slot={MACRO_DIAGNOSTIC_SLOT}
            data-severity={diagnostic.severity}
          >
            <Row gap="block" justify="between" align="center">
              {/* The text that carried it: the card, and which of its fields when the engine knows. */}
              <Text voice="datum">
                {diagnostic.field === undefined ? diagnostic.source : `${diagnostic.source} · ${CHARACTER_FACET_LABELS[diagnostic.field]}`}
              </Text>
              {/* An outline, not a solid fill: the kind is a label on the row, and the severity is said in words below. */}
              <Badge tone={diagnostic.severity === "error" ? "destructive" : "warning"} variant="outline" size="sm">
                {macroDiagnosticLabel(diagnostic)}
              </Badge>
            </Row>
            <Text voice="gloss">{`${MACRO_SEVERITY_WORDS[diagnostic.severity]}: ${macroDiagnosticLine({ ...diagnostic, line: diagnostic.span.line }, SHOWS_LINE)}`}</Text>
          </Stack>
        ))}
      </Stack>
    </Section>
  );
}
