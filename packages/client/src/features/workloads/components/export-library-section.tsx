// export-library-section — the Backup & Restore pane's export half: a checkbox per portable kind, a
// note that media travels automatically, and the "Download my library" action; then the SillyTavern export, whose
// preflight previews what carries and what stays before the download. Owner-scoped by the server; this surface just
// picks the kinds, previews the notes the zip's report will hold, and triggers the browser download. The SillyTavern export is always the whole library, since
// SillyTavern pairs chats with their cards by folder, so it offers no kind picks.

import type { PortableKind } from "@orb/contracts/portability";
import { PORTABLE_EXPORT_CARRY, PORTABLE_EXPORT_REPORT_FILE } from "@orb/contracts/portability";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { Fieldset, FieldsetLegend } from "@orb/ui/fieldset";
import { Download, Icon } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import { CommitRow, SettingCheckboxRow, SettingRowGroup, SettingTrackRow } from "#components";
import { RETRY_NAME, testId } from "#lib";
import type { LibraryExportPreview } from "../hooks/use-library-export-preview.ts";
import { useLibraryExportPreview } from "../hooks/use-library-export-preview.ts";
import { useStExportPreview } from "../hooks/use-st-export-preview.ts";
import { EXPORTABLE_KINDS, PORTABLE_KIND_LABELS } from "../lib/portability-model.ts";
import { ST_EXPORT_DOWNLOAD_NAME, ST_EXPORT_LEDE, ST_EXPORT_OPEN_NAME, ST_EXPORT_PLACEMENT_NOTE, ST_EXPORT_TITLE } from "../lib/st-export-names.ts";
import {
  EXPORT_DOWNLOAD_NAME,
  EXPORT_INCLUDE_LEGEND,
  EXPORT_NOTES_LIST_NAME,
  EXPORT_PREFLIGHT_TITLE,
  EXPORT_PREVIEW_FAILED,
  EXPORT_READING,
  EXPORT_RUNNING,
  exportNoteLine,
  exportNotesCountLine,
} from "../lib/workloads-names.ts";
import { StExportPreviewSummary } from "./import-preview-summary.tsx";

/** THE "INCLUDE" GROUP IS A BULK DEFAULT, SO IT SPENDS NO ACCENT (#1110, owner ruling 2026-09-02).
 *  Every exportable kind starts SELECTED — that is the useState seed below and it is the right default —
 *  so the accent skin painted eleven saturated squares before the user had decided anything, making the
 *  unremarkable default the loudest ink in the pane. The tone is chosen ONCE, here, for the whole
 *  fieldset (not per row): one group-level decision, applied to every row it owns. Polarity is unchanged
 *  — checked still carries its own ink (`checkbox/variants.ts`'s `quiet` arm), just not the ember. */
const INCLUDE_GROUP_TONE = "quiet";

/** The SillyTavern export: its open button, then the preflight that previews the dry run and confirms the download. The
 *  download appears only beside a preview that read. The open button and the retry unmount as the preflight opens and
 *  re-reads, so focus is handed on: the preflight takes it while it reads, and the open button takes it back on close. */
function StExport(): ReactElement {
  const { state, open, close, download } = useStExportPreview();
  const preflightRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const isOpen = state.status !== "off";
  const reading = state.status === "reading";
  useEffect(() => {
    if (reading) {
      preflightRef.current?.focus({ preventScroll: true });
    }
  }, [reading]);
  useEffect(() => {
    if (!isOpen && wasOpen.current) {
      openRef.current?.focus();
    }
    wasOpen.current = isOpen;
  }, [isOpen]);
  if (state.status === "off") {
    return (
      <Stack gap="field">
        <Text cap="prose" ink="muted">
          {ST_EXPORT_LEDE}
        </Text>
        <Row justify="start">
          <Button variant="outline" onClick={open} ref={openRef}>
            {ST_EXPORT_OPEN_NAME}
          </Button>
        </Row>
      </Stack>
    );
  }
  return (
    // Focusable by script, not a tab stop: a screen reader lands on the group's name when the preview opens or reads again.
    <Card aria-label={ST_EXPORT_TITLE} focusable={true} padding="none" ref={preflightRef} role="group" shape="row" tabIndex={-1} variant="outline">
      <Stack gap="field" padding="field">
        <Text voice="promoted">{ST_EXPORT_TITLE}</Text>
        <StExportPreviewSummary state={state} onRetry={open} />
        <Text cap="prose" voice="reading">
          {ST_EXPORT_PLACEMENT_NOTE}
        </Text>
        <CommitRow surface="island" onCancel={close}>
          {state.status === "ready" ? <Button onClick={download}>{ST_EXPORT_DOWNLOAD_NAME}</Button> : null}
        </CommitRow>
      </Stack>
    </Card>
  );
}

/** What the library preflight says for each state of its dry run; the ready state lists every note the zip's report
 *  will hold, one line each, as the import report lists its notes. */
function LibraryExportPreviewBody({ preview, onRetry }: { readonly preview: LibraryExportPreview; readonly onRetry: () => void }): ReactElement {
  const { state } = preview;
  switch (state.status) {
    case "off":
    case "reading":
      return (
        <Text voice="reading" role="status">
          {EXPORT_READING}
        </Text>
      );
    case "failed":
    case "running": {
      const line: string = state.status === "failed" ? EXPORT_PREVIEW_FAILED : EXPORT_RUNNING;
      return (
        <Stack gap="tight">
          <Text voice="reading" tone="destructive" role="status">
            {line}
          </Text>
          <Row justify="start">
            <Button variant="outline" onClick={onRetry}>
              {RETRY_NAME}
            </Button>
          </Row>
        </Stack>
      );
    }
    case "ready": {
      const { notes } = state.report;
      return (
        <Stack gap="field">
          <Text voice="reading">{exportNotesCountLine(notes.length, PORTABLE_EXPORT_REPORT_FILE)}</Text>
          {notes.length === 0 ? null : (
            <Stack aria-label={EXPORT_NOTES_LIST_NAME} cap="prose" gap="field" role="list">
              {notes.map((note) => (
                <Text key={`${note.kind}:${note.item}:${note.carried}`} voice="gloss" role="listitem" wrap="anywhere">
                  {exportNoteLine(PORTABLE_KIND_LABELS[note.kind], note.item, note.carried === PORTABLE_EXPORT_CARRY.leftOut)}
                </Text>
              ))}
            </Stack>
          )}
        </Stack>
      );
    }
  }
}

/** The export controls: per-kind checkboxes, then the download button, which opens a preflight that reads the zip's notes
 *  before it downloads. */
export function ExportLibrarySection(): ReactElement {
  const [selected, setSelected] = useState<ReadonlySet<PortableKind>>(() => new Set(EXPORTABLE_KINDS));
  const preview = useLibraryExportPreview();
  const preflightRef = useRef<HTMLDivElement>(null);
  const reading = preview.state.status === "reading";
  useEffect(() => {
    if (reading) {
      preflightRef.current?.focus({ preventScroll: true });
    }
  }, [reading]);

  const toggle = (kind: PortableKind, next: boolean): void => {
    setSelected((prev) => {
      const draft = new Set(prev);
      if (next) {
        draft.add(kind);
      } else {
        draft.delete(kind);
      }
      return draft;
    });
  };

  const openPreview = (): void => {
    preview.open(selected);
  };

  return (
    <Stack cap="reading" gap="block">
      <Text cap="prose" ink="muted">
        Download a zip of your library to back it up or move it to another Orbweaver. Media (avatars, gallery, generated images) always travels with it. When a
        row can't be carried as stored, the zip's {PORTABLE_EXPORT_REPORT_FILE} says which.
      </Text>
      <Fieldset>
        <FieldsetLegend>{EXPORT_INCLUDE_LEGEND}</FieldsetLegend>
        {/* Choices share their label track without stacking each mark beneath its label in a narrow host. */}
        <SettingRowGroup kind="choices">
          {EXPORTABLE_KINDS.map((kind) => (
            <SettingTrackRow key={kind}>
              <SettingCheckboxRow
                orientation="inline"
                label={PORTABLE_KIND_LABELS[kind]}
                checked={selected.has(kind)}
                tone={INCLUDE_GROUP_TONE}
                onChange={(next): void => toggle(kind, next)}
              />
            </SettingTrackRow>
          ))}
        </SettingRowGroup>
      </Fieldset>
      {preview.state.status === "off" ? (
        <Row justify="start">
          <Button disabled={selected.size === 0} onClick={openPreview} data-testid={testId("backupExportButton")}>
            <Icon icon={Download} size="sm" />
            {EXPORT_DOWNLOAD_NAME}
          </Button>
        </Row>
      ) : (
        // Focusable by script, not a tab stop: a screen reader lands on the group's name when the preview opens.
        <Card aria-label={EXPORT_PREFLIGHT_TITLE} focusable={true} padding="none" ref={preflightRef} role="group" shape="row" tabIndex={-1} variant="outline">
          <Stack gap="field" padding="field">
            <Text voice="promoted">{EXPORT_PREFLIGHT_TITLE}</Text>
            <LibraryExportPreviewBody preview={preview} onRetry={openPreview} />
            <CommitRow surface="island" onCancel={preview.close}>
              {preview.state.status === "ready" ? (
                <Button onClick={preview.download}>
                  <Icon icon={Download} size="sm" />
                  {EXPORT_DOWNLOAD_NAME}
                </Button>
              ) : null}
            </CommitRow>
          </Stack>
        </Card>
      )}
      <StExport />
    </Stack>
  );
}
