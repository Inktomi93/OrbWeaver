// The Custom connection's sampler grid: one row per knob in `SAMPLER_KNOBS`, so a new knob gets its row with no change
// here. Each row reads the server's record (`samplerRecordOf`) and the knob's preset meaning (`SAMPLER_MEANINGS`), which
// decides the cells it has: a range for a range knob, an off and a whole-context spelling where the meaning has one, a
// format where the meaning allows more than one. Edit opens the row's record below the grid; Save hands the record to the
// editor, which writes it on the connection.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type {
  Capability,
  EndpointFeatures,
  GenerationCapability,
  Range,
  SamplerKnob,
  SamplerRecord,
  SamplerSpelling,
  SamplerWireFormat,
  SamplingCapability,
} from "@orb/contracts/inference";
import { isRangeSampler, SAMPLER_KNOBS, SAMPLER_MEANINGS, samplerRecordOf } from "@orb/contracts/inference";
import { Button } from "@orb/ui/button";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import { NumberField } from "@orb/ui/number-field";
import type { SelectItems } from "@orb/ui/select";
import { Select } from "@orb/ui/select";
import { Switch } from "@orb/ui/switch";
import type { TableColumn } from "@orb/ui/table";
import { Table } from "@orb/ui/table";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import {
  SAMPLER_CANCEL_NAME,
  SAMPLER_FIELD_LABELS,
  SAMPLER_FORMAT_LABELS,
  SAMPLER_GRID_COLUMNS,
  SAMPLER_GRID_GLOSS,
  SAMPLER_GRID_TITLE,
  SAMPLER_NO_SPELLING,
  SAMPLER_SAVE_NAME,
  SAMPLER_TAKES_TEXT,
  SAMPLER_UNSTATED,
  samplerEditName,
  samplerEditorTitle,
  samplerRunsOffText,
} from "../lib/sampler-grid-names.ts";

export interface ConnectionSamplerGridProps {
  readonly capability: Capability;
  /** The connection's server is the user's own, which states its samplers; a hosted row's are the vendor's. */
  readonly ownServer: boolean;
  readonly features: Pick<EndpointFeatures, "samplerKeys">;
  readonly busy: boolean;
  /** Writes `record`; `sampling` is the set the connection reads now, which the write states whole. */
  readonly onSave: (knob: SamplerKnob, record: SamplerRecord, sampling: SamplingCapability) => void;
}

type SamplerGridProps = Omit<ConnectionSamplerGridProps, "capability" | "ownServer"> & {
  readonly generation: Pick<GenerationCapability, "sampling" | "samplerSpellings">;
};

interface GridRow {
  readonly knob: SamplerKnob;
  readonly record: SamplerRecord;
}

const FORMAT_LABELS: Readonly<Record<SamplerWireFormat, string>> = SAMPLER_FORMAT_LABELS;

function rangeText(range: Range | undefined): string {
  return range === undefined ? SAMPLER_UNSTATED : `${String(range.min)} to ${String(range.max)}`;
}

/** A meaning's cell: the server's own value, its absence, or the preset's value where the server states none. */
function meaningText(own: number | null | undefined, preset: number | undefined): string {
  if (own === null) {
    return SAMPLER_NO_SPELLING;
  }
  const value = own ?? preset;
  return value === undefined ? SAMPLER_UNSTATED : String(value);
}

function offText(knob: SamplerKnob, spelling: SamplerSpelling): string {
  const text = meaningText(spelling.off, SAMPLER_MEANINGS[knob].off);
  return spelling.defaultOff === true ? samplerRunsOffText(text) : text;
}

function formatText(knob: SamplerKnob, spelling: SamplerSpelling): string {
  const formats = SAMPLER_MEANINGS[knob].formats;
  const format = spelling.format ?? formats?.[0];
  return format === undefined ? SAMPLER_UNSTATED : FORMAT_LABELS[format];
}

/** The grid on a generation model's own server, and nothing elsewhere. */
export function ConnectionSamplerGrid({ capability, ownServer, ...rest }: ConnectionSamplerGridProps): ReactElement | null {
  return ownServer && capability.kind === "generation" ? <SamplerGrid generation={capability.generation} {...rest} /> : null;
}

function SamplerGrid({ generation, features, busy, onSave }: SamplerGridProps): ReactElement {
  const [editing, setEditing] = useState<SamplerKnob | null>(null);
  const rows: readonly GridRow[] = SAMPLER_KNOBS.map((knob) => ({ knob, record: samplerRecordOf(knob, generation, features) }));
  const columns: readonly TableColumn<GridRow>[] = [
    { id: "sampler", header: SAMPLER_GRID_COLUMNS.sampler, accessor: (row) => ADJUSTED_KNOB_NAMES[row.knob].label },
    { id: "takes", header: SAMPLER_GRID_COLUMNS.takes, accessor: (row) => (row.record.takes ? SAMPLER_TAKES_TEXT.true : SAMPLER_TAKES_TEXT.false) },
    { id: "sentAs", header: SAMPLER_GRID_COLUMNS.sentAs, accessor: (row) => row.record.sentAs },
    { id: "range", header: SAMPLER_GRID_COLUMNS.range, accessor: (row) => rangeText(row.record.range) },
    { id: "suggested", header: SAMPLER_GRID_COLUMNS.suggested, accessor: (row) => rangeText(row.record.spelling.suggested) },
    { id: "off", header: SAMPLER_GRID_COLUMNS.off, accessor: (row) => offText(row.knob, row.record.spelling) },
    {
      id: "wholeContext",
      header: SAMPLER_GRID_COLUMNS.wholeContext,
      accessor: (row) => meaningText(row.record.spelling.special?.wholeContext, SAMPLER_MEANINGS[row.knob].special?.wholeContext),
    },
    { id: "format", header: SAMPLER_GRID_COLUMNS.format, accessor: (row) => formatText(row.knob, row.record.spelling) },
    {
      id: "scale",
      header: SAMPLER_GRID_COLUMNS.scale,
      accessor: (row) => (row.record.spelling.scale === undefined ? SAMPLER_UNSTATED : String(row.record.spelling.scale)),
    },
    {
      id: "edit",
      header: SAMPLER_GRID_COLUMNS.edit,
      accessor: () => null,
      align: "end",
      cell: (_value, row) => (
        <Button disabled={busy} onClick={(): void => setEditing(row.knob)} size="sm" type="button" variant="ghost">
          {samplerEditName(ADJUSTED_KNOB_NAMES[row.knob].label)}
        </Button>
      ),
    },
  ];
  const edited = rows.find((row) => row.knob === editing);
  return (
    <Stack gap="row">
      <Text voice="label">{SAMPLER_GRID_TITLE}</Text>
      <Text voice="gloss">{SAMPLER_GRID_GLOSS}</Text>
      <Table
        aria-label={SAMPLER_GRID_TITLE}
        columns={columns}
        data={rows}
        defaultPagination={{ pageIndex: 0, pageSize: rows.length }}
        getRowId={(row): string => row.knob}
      />
      {edited === undefined ? null : (
        <SamplerRecordEditor
          busy={busy}
          key={edited.knob}
          knob={edited.knob}
          onCancel={(): void => setEditing(null)}
          onSave={(record): void => {
            onSave(edited.knob, record, generation.sampling);
            setEditing(null);
          }}
          record={edited.record}
        />
      )}
    </Stack>
  );
}

/** A number cell of the editor: blank states nothing. */
function NumberCell({
  label,
  value,
  busy,
  onChange,
}: {
  readonly label: string;
  readonly value: number | undefined;
  readonly busy: boolean;
  readonly onChange: (next: number | undefined) => void;
}): ReactElement {
  return (
    <Field label={label}>
      <NumberField aria-label={label} disabled={busy} onValueChange={(next): void => onChange(next ?? undefined)} value={value ?? null} />
    </Field>
  );
}

function SwitchCell({
  label,
  checked,
  busy,
  onChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly busy: boolean;
  readonly onChange: (next: boolean) => void;
}): ReactElement {
  return (
    <Row align="center" gap="field">
      <Switch aria-label={label} checked={checked} disabled={busy} onCheckedChange={onChange} />
      <Text voice="label">{label}</Text>
    </Row>
  );
}

/** A range from two cells; a half-stated range states nothing. */
function rangeFrom(min: number | undefined, max: number | undefined): Range | undefined {
  return min === undefined || max === undefined ? undefined : { min, max };
}

/** The spelling with `key` set, or cleared where `value` states nothing. */
function withSpelling<K extends keyof SamplerSpelling>(spelling: SamplerSpelling, key: K, value: SamplerSpelling[K] | undefined): SamplerSpelling {
  const { [key]: _replaced, ...rest } = spelling;
  return value === undefined ? rest : { ...rest, [key]: value };
}

function SamplerRecordEditor({
  knob,
  record,
  busy,
  onSave,
  onCancel,
}: {
  readonly knob: SamplerKnob;
  readonly record: SamplerRecord;
  readonly busy: boolean;
  readonly onSave: (record: SamplerRecord) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const [draft, setDraft] = useState(record);
  const meaning = SAMPLER_MEANINGS[knob];
  const ranged = isRangeSampler(knob);
  const spelling = draft.spelling;
  const setSpelling = <K extends keyof SamplerSpelling>(key: K, value: SamplerSpelling[K] | undefined): void =>
    setDraft({ ...draft, spelling: withSpelling(spelling, key, value) });
  const formats = meaning.formats ?? [];
  const formatItems: SelectItems = formats.map((format) => ({ value: format, label: FORMAT_LABELS[format] }));
  const label = ADJUSTED_KNOB_NAMES[knob].label;
  return (
    <Stack gap="row">
      <Text voice="label">{samplerEditorTitle(label)}</Text>
      <SwitchCell busy={busy} checked={draft.takes} label={SAMPLER_FIELD_LABELS.takes} onChange={(takes): void => setDraft({ ...draft, takes })} />
      <Field label={SAMPLER_FIELD_LABELS.sentAs}>
        <Input
          aria-label={SAMPLER_FIELD_LABELS.sentAs}
          autoComplete="off"
          disabled={busy}
          onChange={(event): void => setDraft({ ...draft, sentAs: event.target.value })}
          value={draft.sentAs}
        />
      </Field>
      {ranged ? (
        <Row gap="field" wrap={true}>
          <NumberCell
            busy={busy}
            label={SAMPLER_FIELD_LABELS.min}
            onChange={(min): void => setDraft({ ...draft, range: rangeFrom(min, draft.range?.max) })}
            value={draft.range?.min}
          />
          <NumberCell
            busy={busy}
            label={SAMPLER_FIELD_LABELS.max}
            onChange={(max): void => setDraft({ ...draft, range: rangeFrom(draft.range?.min, max) })}
            value={draft.range?.max}
          />
          <NumberCell
            busy={busy}
            label={SAMPLER_FIELD_LABELS.suggestedMin}
            onChange={(min): void => setSpelling("suggested", rangeFrom(min, spelling.suggested?.max))}
            value={spelling.suggested?.min}
          />
          <NumberCell
            busy={busy}
            label={SAMPLER_FIELD_LABELS.suggestedMax}
            onChange={(max): void => setSpelling("suggested", rangeFrom(spelling.suggested?.min, max))}
            value={spelling.suggested?.max}
          />
          <NumberCell busy={busy} label={SAMPLER_FIELD_LABELS.scale} onChange={(scale): void => setSpelling("scale", scale)} value={spelling.scale} />
        </Row>
      ) : null}
      {meaning.off === undefined ? null : (
        <Row align="end" gap="field" wrap={true}>
          <SwitchCell
            busy={busy}
            checked={spelling.off !== null}
            label={SAMPLER_FIELD_LABELS.hasOff}
            onChange={(has): void => setSpelling("off", has ? undefined : null)}
          />
          {spelling.off === null ? null : (
            <NumberCell busy={busy} label={SAMPLER_FIELD_LABELS.off} onChange={(off): void => setSpelling("off", off)} value={spelling.off ?? meaning.off} />
          )}
          <SwitchCell
            busy={busy}
            checked={spelling.defaultOff === true}
            label={SAMPLER_FIELD_LABELS.defaultOff}
            onChange={(defaultOff): void => setSpelling("defaultOff", defaultOff ? true : undefined)}
          />
        </Row>
      )}
      {meaning.special?.wholeContext === undefined ? null : (
        <Row align="end" gap="field" wrap={true}>
          <SwitchCell
            busy={busy}
            checked={spelling.special?.wholeContext !== null}
            label={SAMPLER_FIELD_LABELS.hasWholeContext}
            onChange={(has): void => setSpelling("special", has ? undefined : { wholeContext: null })}
          />
          {spelling.special?.wholeContext === null ? null : (
            <NumberCell
              busy={busy}
              label={SAMPLER_FIELD_LABELS.wholeContext}
              onChange={(wholeContext): void => setSpelling("special", wholeContext === undefined ? undefined : { wholeContext })}
              value={spelling.special?.wholeContext ?? meaning.special.wholeContext}
            />
          )}
        </Row>
      )}
      {formats.length > 1 ? (
        <Field label={SAMPLER_FIELD_LABELS.format}>
          <Select
            aria-label={SAMPLER_FIELD_LABELS.format}
            disabled={busy}
            items={formatItems}
            onValueChange={(next): void =>
              setSpelling(
                "format",
                formats.find((format) => format === next),
              )
            }
            value={spelling.format ?? formats[0]}
          />
        </Field>
      ) : null}
      <Row gap="field">
        <Button disabled={busy} onClick={(): void => onSave(draft)} size="sm" type="button">
          {SAMPLER_SAVE_NAME}
        </Button>
        <Button disabled={busy} onClick={onCancel} size="sm" type="button" variant="ghost">
          {SAMPLER_CANCEL_NAME}
        </Button>
      </Row>
    </Stack>
  );
}
