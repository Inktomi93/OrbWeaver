// The macro-diagnostics readout of the Preview tab's Diagnostics drawer: each macro the engine flagged while the
// prompt rendered (an unknown macro, a wrong argument, an `{{expr}}` that failed or spent its CEL budget), with the
// card whose text carried it. It answers "why did that text vanish", which the rendered prompt cannot.
// Host-only by inheritance: it renders the `AssembleTrace` the host-gated `previewAssembly` read returned.

import type { AssembleMacroDiagnostic } from "@orb/contracts/chat";
import { Badge } from "@orb/ui/badge";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { MACRO_DIAGNOSTIC_SLOT } from "#lib";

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
            key={`${diagnostic.source}:${diagnostic.code}:${diagnostic.span.offset}:${diagnostic.message}`}
            gap="row"
            data-slot={MACRO_DIAGNOSTIC_SLOT}
            data-severity={diagnostic.severity}
          >
            <Row gap="block" justify="between" align="center">
              <Text voice="datum">{diagnostic.source}</Text>
              <Badge tone={diagnostic.severity === "error" ? "destructive" : "warning"} variant="solid" size="sm">
                {diagnostic.refusal ?? diagnostic.code}
              </Badge>
            </Row>
            <Text voice="gloss">{`Line ${diagnostic.span.line}, column ${diagnostic.span.col}: ${diagnostic.message}`}</Text>
          </Stack>
        ))}
      </Stack>
    </Section>
  );
}
