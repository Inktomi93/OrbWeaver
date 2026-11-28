// The user-macro readout of the Preview tab's Diagnostics drawer: which macros this turn had, from which home,
// and which lost a name and to whom. It is the one place an author sees a collision only the turn can decide.
// Host-only by inheritance: it renders the `AssembleTrace` the host-gated `previewAssembly` read returned.

import type { MacroSlice, MacroSliceEntry } from "@orb/contracts/chat";
import { Badge } from "@orb/ui/badge";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { usePluginMacroPlanes } from "#data";
import { macroSourceLabel } from "#lib";

/** Why a plugin macro in a preview shows no value. */
const DEFERRED_NOTE = "Its plugin runs when the turn does, so a preview names it without a value.";

/** What the second name beside a live macro is: the spelling it had before, which still works. */
const OLDER_SPELLING_NOTE = "Older spelling, still accepted:";

/** The home a macro came from, in the browser's own words; a plugin is named by its display name. */
function useSourceLabel(): (entry: MacroSliceEntry) => string {
  const planes = usePluginMacroPlanes();
  return ({ source }) => {
    const name = source.kind === "plugin" ? planes.find((plane) => plane.source.kind === "plugin" && plane.source.id === source.id)?.name : undefined;
    return macroSourceLabel({ source, defs: [], ...(name === undefined ? {} : { name }) });
  };
}

/** The legacy spellings a macro still answers to, by the live name they point at. */
function aliasNamesByTarget(entries: readonly MacroSliceEntry[]): ReadonlyMap<string, readonly string[]> {
  const byTarget = new Map<string, string[]>();
  for (const { name, aliasOf } of entries) {
    if (aliasOf !== undefined) {
      byTarget.set(aliasOf, [...(byTarget.get(aliasOf) ?? []), name]);
    }
  }
  return byTarget;
}

/** `undefined` ⇒ no home offered a user macro this turn, and the section is omitted. */
export function MacroSliceDetail({ macros }: { readonly macros: MacroSlice | undefined }): ReactElement | null {
  return macros === undefined ? null : <MacroSliceSection macros={macros} />;
}

// Its own component so the plugin names are read only where there is a slice to label.
function MacroSliceSection({ macros }: { readonly macros: MacroSlice }): ReactElement {
  const sourceLabel = useSourceLabel();
  const aliases = aliasNamesByTarget(macros.registered);
  const own = macros.registered.filter((entry) => entry.aliasOf === undefined);
  return (
    <Section heading={<Text voice="kicker">{`Macros: ${own.length} registered, ${macros.rejected.length} rejected`}</Text>}>
      <Stack gap="field">
        {macros.rejected.map((entry) => (
          <Stack key={`${entry.source.kind}:${entry.source.id}:${entry.name}:${entry.reason}`} gap="row" data-slot="macro-rejected">
            <Row gap="block" justify="between" align="center">
              <Text voice="datum">{`{{${entry.name}}}`}</Text>
              <Badge tone="warning" variant="solid" size="sm">
                {sourceLabel(entry)}
              </Badge>
            </Row>
            <Text voice="gloss">{`Rejected: ${entry.reason}.`}</Text>
          </Stack>
        ))}
        {own.map((entry) => (
          <Stack
            key={`${entry.source.kind}:${entry.source.id}:${entry.name}`}
            gap="row"
            data-slot="macro-registered"
            {...(entry.deferred === true ? { "data-deferred": "" } : {})}
          >
            <Row gap="block" justify="between" align="center">
              <Text voice="datum">{`{{${entry.name}}}`}</Text>
              <Text voice="gloss">{sourceLabel(entry)}</Text>
            </Row>
            {(aliases.get(entry.name) ?? []).length === 0 ? null : (
              // The names differ because the live one is the current spelling; a macro saved under the older one keeps rendering.
              <Text voice="gloss" data-slot="macro-aliases">
                {`${OLDER_SPELLING_NOTE} ${(aliases.get(entry.name) ?? []).map((alias) => `{{${alias}}}`).join(", ")}`}
              </Text>
            )}
            {entry.deferred === true ? <Text voice="gloss">{DEFERRED_NOTE}</Text> : null}
          </Stack>
        ))}
      </Stack>
    </Section>
  );
}
