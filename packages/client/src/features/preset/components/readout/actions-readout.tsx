// The ACTIONS view's CONTEXT readout: the DELIVERY PATH + the RESOLVED PREVIEW.
//
// THE DELIVERY PATH IS PER-KIND (the Actions-tab IA §2.3 — UI-Arch §4.2, CONTEXT is config OF the active
// artifact). It used to be a STANDING marker cluster: every selected row — a guided steer, a game-turn teach,
// an extraction tool description — got the byte-identical "Guided instruction · position SETUP · role system",
// which is a FALSE path for everything outside the guided family (a teach rides the game turn's steering
// reminder; an extract row rides the state round and never enters the chat prompt at all). The dispatch is the
// house exhaustive Record over `TemplateKind` (`TEMPLATE_KIND_DELIVERY`, template-rows.ts — derived from the
// LIVE assembly code, receipts in the design doc §1): the guided kinds keep the marker cluster, every other
// kind states its own truth, and a NEW kind fails `tsc` until its delivery is stated.
//
// The marker-name click is a sanctioned NAVIGATION echo (§16 row 19) through `openSectionInPrompt` — the
// ONE cross-view section door: it switches to the PROMPT view AND selects the marker's rack row, which is
// exactly what this panel's own note promises. Selecting alone left the reader in Actions with nothing
// visibly changed (crunch-list O-13).
//
// THE RESOLVED PREVIEW (D8 / §7.1) answers the second question — "what does the model actually receive when I
// fire this?" — and it has TWO honest arms, never a blank one:
//
//   BOUND: with a chat bound (the auto-bind above the panel), the SELECTED template is rendered by the CHAT
//   through the one `previewActionTemplates` read. Identity macros resolve for REAL, because the chat is what
//   owns that resolution (Ruling B: the editor displays a chat-side answer, it never re-derives one). The
//   FIRE-TIME tokens survive as tokens: `{{input}}` is the steer you have not typed and `{{person}}` the
//   perspective you have not picked, so substituting either would fabricate a value — the one thing §7's
//   honesty pin forbids. The gloss NAMES what resolved and through what, so the reader can tell a real
//   resolution from a claimed one — and its deferred-token TAIL is per-kind too ("when you fire the action"
//   is only true of a row a user fires; an extract row's tokens are DATA the seam splices at the state
//   round, which the chat macro engine passes through untouched by design).
//
//   UNBOUND: the chat-free token view — the template with every macro chipped and unresolved. This is the
//   `{planned}`-free floor, not a degradation: it states the CONDITION under which the tokens fill in
//   ([[empty-states-are-load-bearing]]) — per kind, because "every macro here resolves in chat" was only
//   ever true of the guided family.

import type { PromptSection, UserMacroSpec } from "@orb/contracts/preset";
import { isPresetProseSlotId } from "@orb/contracts/prose";
import type { ChatId, PresetId } from "@orb/kit/ids";
import type { MacroDiagnostic, MacroRun } from "@orb/kit/macro";
import { scanMacroRuns } from "@orb/kit/macro";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Heading, Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, usePluginMacroPlanes, useSuspenseQuery, useTRPC } from "#data";
import { macroFieldHelper } from "#forms/editor";
import { macroCatalog, macroTextDiagnostics, OS_PREFERENCE_LABELS, testId, trpcErrorCode, viewerTimeZone } from "#lib";
import {
  PRESET_ACTIONS_PREVIEW_READ_LABEL,
  PRESET_READOUT_NOT_HOST_INSPECTED,
  presetActionReadoutName,
  TEMPLATE_KIND_UNBOUND_GLOSS,
} from "#src/features/preset/lib/preset-names.ts";
import { openSectionInPrompt } from "#src/features/preset/lib/preset-nav.ts";
import type { TemplateRow } from "#src/features/preset/lib/template-rows.ts";
import {
  inspectedTemplateRow,
  proseSlotMacroSuggestions,
  TEMPLATE_KIND_DELIVERY,
  TEMPLATE_KIND_FIRE_TIME,
  templateFieldSuggestions,
  templatePreview,
} from "#src/features/preset/lib/template-rows.ts";
import { useSelectedPresetTemplateId } from "#state";
import { MacroText } from "../macro-text.tsx";
import { deriveZones } from "../prompt-assembly/derive-zones.ts";
import { DatumRow } from "./readout-parts.tsx";

export interface ActionsReadoutProps {
  readonly sections: readonly PromptSection[];
  /** The preset being inspected — the `presetOverride` half of the bound read (assemble the bound chat as if
   *  THIS preset were active), so the preview describes what you are editing, not what the room adopted. */
  readonly presetId: PresetId;
  /** The bound chat, or `null` for the unbound/dismissed arm. Resolved once by the readout and threaded down:
   *  the binding is ONE state with ONE home, never re-derived per panel. */
  readonly boundChatId: ChatId | null;
  /** The template whose delivery this preset stores — read off the form's saved config so the preview shows
   *  the same bytes the row does when nothing is bound. */
  readonly templateText: (id: string) => string;
  /** The preset's own macros, so a template that calls one is not reported unknown here when its field does not report it. */
  readonly userMacros: readonly UserMacroSpec[];
}

/** What the template field lists for this row's text, read once here so the readout beside the field says the same: the
 *  flagged chips by severity, and the field's own list of them. */
interface TemplateDiagnostics {
  readonly flagged: ReadonlyMap<string, MacroDiagnostic["severity"]>;
  readonly list: ReactElement | undefined;
}

function useTemplateDiagnostics(row: TemplateRow, text: string, presetId: PresetId, userMacros: readonly UserMacroSpec[]): TemplateDiagnostics {
  const pluginPlanes = usePluginMacroPlanes();
  const defId = row.def.id;
  const catalog = isPresetProseSlotId(defId)
    ? proseSlotMacroSuggestions(defId)
    : macroCatalog({ source: { kind: "preset", id: presetId }, current: true, defs: userMacros }, pluginPlanes).suggestions;
  const suggestions = templateFieldSuggestions(row.def, catalog);
  const flagged = new Map<string, MacroDiagnostic["severity"]>();
  for (const entry of macroTextDiagnostics(text, suggestions)) {
    // A run's value is the call without its braces and inner whitespace; an error outranks a warning on the same run.
    const run = entry.macro.slice(2, -2).trim();
    if (flagged.get(run) !== "error") {
      flagged.set(run, entry.severity);
    }
  }
  return { flagged, list: macroFieldHelper(text, suggestions) };
}

export function ActionsReadout({ sections, presetId, boundChatId, templateText, userMacros }: ActionsReadoutProps): ReactElement {
  // The SHARED fallback (`inspectedTemplateRow`) — the same one the list highlights with, so the panel and
  // the pane beside it always name the same row. `TEMPLATE_DEFS` is a non-empty tuple, so there is no
  // empty-registry arm and no `null` return.
  const row = inspectedTemplateRow(useSelectedPresetTemplateId());
  const delivery = TEMPLATE_KIND_DELIVERY[row.def.kind];
  const authored = templatePreview(templateText(row.def.id), row.factoryDefault);
  const diagnostics = useTemplateDiagnostics(row, authored, presetId, userMacros);
  return (
    // THE PANEL SAYS WHAT IT IS ABOUT (side-eye 2026-08-08 P2). It rendered a delivery path and a resolved
    // preview as authoritative CONTEXT with the row's name buried in the SECOND section's kicker — and, with
    // nothing selected, with no row highlighted anywhere on screen. The region's accessible NAME carries the
    // row, and the visible header below it says the same thing in the same words (WCAG 2.5.3: what is spoken
    // is what is shown).
    <Stack aria-label={presetActionReadoutName(row.def.label)} gap="section" role="region">
      {/* The PANEL's own header — a real `h2` above the section `h3`s, so the readout's subject is the first
          thing the outline (and the eye) reaches instead of being a suffix on the second section's kicker.
          The live announce is on it: selection is driven from the OTHER pane, so a screen-reader user who
          clicks a row gets no focus change and — without this — no signal that the whole panel just
          re-described itself. `polite` because it follows a deliberate act; it interrupts nothing. */}
      <Heading aria-live="polite" truncate={true} level={2} voice="label">
        {row.def.label}
      </Heading>
      {delivery.kind === "marker" ? (
        <MarkerDeliveryPath sections={sections} />
      ) : (
        // The kind's own truth (IA §2.3): the channel datum where the marker arm names the marker, the class
        // sentence, and the SELECTED row's own firing condition as the specific — the delivery section is
        // per-row now, and a reader may have scrolled the list away.
        <Section kicker="Delivery path">
          <Row align="center" gap="field">
            <Text voice="label">{delivery.channel}</Text>
          </Row>
          <Text voice="gloss">{delivery.body}</Text>
          <Text voice="gloss">This row: {row.def.fires}.</Text>
        </Section>
      )}
      {/* The row's name moved UP to the panel header (it is a fact about the whole readout, not about this
          one section), so the kicker says what the section is again. */}
      <Section kicker="Resolved">
        {boundChatId === null ? (
          <UnboundPreview diagnostics={diagnostics} row={row} text={authored} />
        ) : (
          <BoundPreview chatId={boundChatId} diagnostics={diagnostics} presetId={presetId} row={row} />
        )}
      </Section>
    </Stack>
  );
}

/** The `guided_instruction` MARKER cluster — the guided family's delivery truth: a system-role steer rides
 *  the marker, so its health/position/role IS "will my customized template actually land". Verbatim the
 *  standing cluster this panel always drew; it just stopped rendering for rows that never ride it. */
function MarkerDeliveryPath({ sections }: { readonly sections: readonly PromptSection[] }): ReactElement {
  const index = sections.findIndex((section) => section.type === "marker" && section.marker === "guided_instruction");
  const marker = index === -1 ? undefined : sections[index];
  if (marker === undefined) {
    return (
      <Section kicker="Delivery path">
        <Row align="center" gap="field">
          <Text voice="label">Guided instruction</Text>
          <Badge tone="warning" variant="solid" size="sm">
            Absent
          </Badge>
        </Row>
        <Text voice="gloss">
          No Guided instruction marker is placed, so a steer has nowhere to land. Every guided template resolves and is then dropped. Add the marker from the
          Add menu in the Prompt view.
        </Text>
      </Section>
    );
  }
  const zones = deriveZones(sections);
  return (
    <Section kicker="Delivery path">
      <Row align="center" gap="field">
        <Button variant="ghost" onClick={(): void => openSectionInPrompt(marker.id)} size="sm" type="button">
          <Text ink="inherit" voice="label">
            Guided instruction
          </Text>
        </Button>
        <Badge tone={marker.enabled ? "success" : "warning"} variant="solid" size="sm">
          {OS_PREFERENCE_LABELS[marker.enabled ? "on" : "off"]}
        </Badge>
      </Row>
      <Stack gap="tight">
        <DatumRow label="Position" value={`${zones.zoneOf(index).toUpperCase()} · ${String(index + 1)} of ${String(sections.length)}`} />
        {/* ONE VOCABULARY with both drill-ins (O-10★): the field is "Role" there, so the datum is `role`
            here — "delivered as" was the third spelling of one thing. */}
        <DatumRow label="Role" value={marker.role} />
      </Stack>
      <Text voice="gloss">
        {marker.enabled
          ? "Clicking the name opens that row in Prompt."
          : "The marker is switched OFF. A steer resolves and is then dropped. Turn it back on from its row in the Prompt view."}
      </Text>
    </Section>
  );
}

/** The chat-free arm: the template as AUTHORED, macros chipped and unresolved, with the condition that fills
 *  them in stated PER KIND (`TEMPLATE_KIND_UNBOUND_GLOSS` — the old standing sentence claimed chat-macro
 *  resolution for rows whose tokens are extraction-seam DATA). Reads the preset's own saved bytes (falling
 *  back to the factory default the row ghosts), so the preview and the Actions row can never show two
 *  different templates. */
function UnboundPreview({
  row,
  text,
  diagnostics,
}: {
  readonly row: TemplateRow;
  readonly text: string;
  readonly diagnostics: TemplateDiagnostics;
}): ReactElement {
  return (
    <Stack gap="tight">
      <MacroText flagged={diagnostics.flagged} tokens={scanMacroRuns(text)} />
      {/* The kind's gloss claims what the readout checked (for the guided kinds, that every macro resolves in chat), which
          is false of a template the field itself flags; the field's own list replaces it, line for line. */}
      {diagnostics.list ?? <Text voice="gloss">{TEMPLATE_KIND_UNBOUND_GLOSS[row.def.kind]}</Text>}
    </Stack>
  );
}

/** The BOUND arm — the ONE `previewActionTemplates` read, projected. The read answers for the WHOLE registry
 *  in one round trip, so switching the selected row re-projects a cached answer instead of refetching. */
function BoundPreview({
  chatId,
  presetId,
  row,
  diagnostics,
}: {
  readonly chatId: ChatId;
  readonly presetId: PresetId;
  readonly row: TemplateRow;
  readonly diagnostics: TemplateDiagnostics;
}): ReactElement {
  // `previewActionTemplates` is host-gated: a member inspecting a room they do not host gets a typed FORBIDDEN,
  // said as the refusal it is; any other failure gets the shared Retry.
  return (
    <QueryBoundary
      resetKeys={[chatId, presetId]}
      fallback={<SkeletonRows count={RESOLVING_SKELETON_ROWS} shape="datum" />}
      renderError={(error, retry): ReactElement =>
        trpcErrorCode(error) === "FORBIDDEN" ? (
          <Text voice="gloss">{PRESET_READOUT_NOT_HOST_INSPECTED}</Text>
        ) : (
          <QueryErrorState label={PRESET_ACTIONS_PREVIEW_READ_LABEL} onRetry={retry} />
        )
      }
    >
      <ResolvedPreview chatId={chatId} diagnostics={diagnostics} presetId={presetId} row={row} />
    </QueryBoundary>
  );
}

const RESOLVING_SKELETON_ROWS = 2;

function ResolvedPreview({
  chatId,
  presetId,
  row,
  diagnostics,
}: {
  readonly chatId: ChatId;
  readonly presetId: PresetId;
  readonly row: TemplateRow;
  readonly diagnostics: TemplateDiagnostics;
}): ReactElement | null {
  const trpc = useTRPC();
  const { data: preview } = useSuspenseQuery(trpc.chat.previewActionTemplates.queryOptions({ chatId, presetId, timeZone: viewerTimeZone() }));
  const resolved = preview.templates.find((template) => template.id === row.def.id)?.resolved;
  if (resolved === undefined) {
    return null;
  }
  const runs = scanMacroRuns(resolved);
  return (
    <Stack gap="tight">
      <Stack data-testid={testId("presetResolvedPreview")} gap="tight">
        <MacroText flagged={diagnostics.flagged} tokens={runs} />
      </Stack>
      <Text voice="gloss">{boundGloss(runs, diagnostics.flagged, preview.identity.user, TEMPLATE_KIND_FIRE_TIME[row.def.kind])}</Text>
      {diagnostics.list}
    </Stack>
  );
}

/** THE GLOSS NAMES THE RESOLUTION, it does not claim one: what `{{user}}` became, and which tokens
 *  deliberately did NOT resolve. A reader can audit the panel from this one line.
 *
 *  The surviving tokens are DERIVED from the rendered text, never a hardcoded pair: everything the chat could
 *  resolve, it did, so whatever is left IS the deferred set — and deriving it keeps the sentence true per
 *  TEMPLATE (a nudge carries no `{{input}}`, and claiming otherwise on its own panel would be a small lie on
 *  the surface whose entire job is not telling them). WHEN they fill is the per-kind `fireTime` phrase: "when
 *  you fire the action" is a click-family fact; an extract row's tokens splice at the state round. */
function boundGloss(runs: readonly MacroRun[], flagged: ReadonlyMap<string, unknown>, user: string | undefined, fireTime: string): string {
  // A flagged macro is not waiting for a later fill: the list beside the gloss says what is wrong with it.
  const names: readonly string[] = runs.filter((run) => run.kind === "macro" && !flagged.has(run.value)).map((run) => `{{${run.value}}}`);
  const remaining: readonly string[] = [...new Set(names)];
  const bound = user === undefined ? "bound to this chat" : `bound: {{user}} resolves through the chat ("${user}")`;
  const deferred = remaining.length === 0 ? "" : ` · ${remaining.join(" ")} stay deferred: ${fireTime}`;
  return `${bound}${deferred} · settle-live`;
}

// The token renderer is `../macro-text` — ONE braced-chip spelling for the whole surface (side-eye F-1
// ruling 1). This panel's chips were already braced and correct; the assembled preview's were bare, and
// unifying them is what makes the rule a property of the surface instead of of this file.
