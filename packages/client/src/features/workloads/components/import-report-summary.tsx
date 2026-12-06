// import-report-summary — the leaf that renders a completed import's normalized `ImportSummary`: a tally
// line (imported · already in your library · skipped · failed) then a per-file list (glyph + path + detail), so a bundle restore
// shows exactly what landed, deduped, was skipped (unknown kind), or failed. Pure presentation over the
// hook's summary — no reads, no state.
//
// NOTES — the planes an import deliberately did NOT assert (today's one member: a re-upload
// whose embedded lorebook was KEPT because the character already holds a primary book the owner may have
// edited). Two homes, because the two import arms carry them at different granularities: the BUNDLE arm's
// `summary.notes` is already flattened batch-wide (no per-file list exists to hang them off); the
// CARD arm's are per-file and ride `outcome.notes` beside the per-file detail it already renders. Neither
// is a toast — an import that silently kept the wrong plane is exactly the "book kept" surprise this
// pairs with (whole reason for existing).

import { Check, Icon, TriangleAlert } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import { Heading, Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { use, useId } from "react";
import { IN_LIBRARY_DETAIL, testId } from "#lib";
import { configSectionRegistryContext } from "#state";
import { IMPORT_SETTING_NOTES_NAME, importSettingNoteLine } from "../lib/import-library-names.ts";
import { settingNoteLabel } from "../lib/import-setting-notes.ts";
import type { ImportSummary } from "../lib/portability-model.ts";
import { summaryCaption } from "../lib/portability-model.ts";

export interface ImportReportSummaryProps {
  readonly summary: ImportSummary;
}

/** What the outcome's icon says: a held file was neither imported nor refused. */
function outcomeLabel(outcome: ImportSummary["outcomes"][number]): string {
  if (!outcome.ok) {
    return "Not imported";
  }
  return outcome.held === true ? IN_LIBRARY_DETAIL : "Imported";
}

/** The tally caption + per-file outcome list for a finished import. */
export function ImportReportSummary({ summary }: ImportReportSummaryProps): ReactElement {
  const settingNotesHeadingId = useId();
  const registry = use(configSectionRegistryContext.Context);
  const sections = (registry?.list() ?? []).map((contribution) => contribution.nav);
  return (
    <Stack gap="block" data-testid={testId("importReport")}>
      <Text voice="lead">{summaryCaption(summary)}</Text>
      {summary.notes.length === 0 ? null : (
        <Stack aria-label="Import notes" cap="prose" gap="field" role="list">
          {summary.notes.map((note) => (
            <Text key={note} voice="gloss" role="listitem">
              {note}
            </Text>
          ))}
        </Stack>
      )}
      {summary.settingNotes.length === 0 ? null : (
        <Stack gap="field" cap="prose">
          <Row align="center" gap="field">
            <Icon icon={TriangleAlert} size="sm" tone="warning" />
            <Heading level={4} voice="label" id={settingNotesHeadingId}>
              {IMPORT_SETTING_NOTES_NAME}
            </Heading>
          </Row>
          <Stack aria-labelledby={settingNotesHeadingId} gap="field" role="list">
            {summary.settingNotes.map(({ path, outcome }) => (
              <Text key={path} voice="gloss" role="listitem">
                {importSettingNoteLine(settingNoteLabel(path, sections), outcome)}
              </Text>
            ))}
          </Stack>
        </Stack>
      )}
      {summary.outcomes.length > 0 ? (
        <Stack aria-label="Imported files" cap="prose" gap="field" role="list">
          {summary.outcomes.map((outcome) => (
            <Stack key={outcome.path} gap="field">
              <Row align="center" gap="row" role="listitem">
                <Icon icon={outcome.ok ? Check : TriangleAlert} size="sm" tone={outcome.ok ? "success" : "destructive"} label={outcomeLabel(outcome)} />
                <Text voice="code" truncate="fill">
                  {outcome.path}
                </Text>
                <Text voice="gloss" whitespace="nowrap">
                  {outcome.detail}
                </Text>
              </Row>
              {(outcome.notes ?? []).map((note) => (
                <Row indent={true} key={note}>
                  <Text voice="gloss">{note}</Text>
                </Row>
              ))}
            </Stack>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}
