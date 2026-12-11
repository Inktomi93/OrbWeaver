// The ONE fact-row grammar the connection editor's Advanced tier renders BOTH its blocks through
// (inference program §5.3a · the step-3b mock `editor.html` Board B): mono key · resolved value + source
// line · one Override per field. `declared` ("What this server accepts") and `features` ("Endpoint quirks")
// are different schemas with the same reading job — what is the resolved value, where did it come from, can
// I change it — so they get ONE row, not two that drift.
//
// AN OVERRIDDEN ROW CHANGES COLOUR AND SWAPS Override→Reset, and its source line restates the value it
// replaced wherever the client can prove one (`connection-editor-model.ts`'s header says exactly where it
// can and cannot). Read-only BY DEFAULT is the point, not timidity: every line already has a correct value,
// and a wrong answer here does not fail loudly — it drops a knob or 400s on the fifth message. Override is
// one press away and per-field, so the user with a genuinely weird box is not blocked; they just have to
// mean it.
//
// THE OVERRIDE CONTROL IS A BUTTON THAT REVEALS AN EDITOR, never the editor itself: the editor's shape
// differs per field (a number, an enum, a string list, a boolean) and a row that sometimes holds a text box
// and sometimes a select is a row with no rhythm. The revealed editor is a real `<Field>`/`<Select>` with a
// real label — the mock draws styled `div`s and answers nothing about focus.

import { Button } from "@orb/ui/button";
import { Field } from "@orb/ui/field";
import { InlineAction } from "@orb/ui/inline-action";
import { Input } from "@orb/ui/input";
import { Grid, Row, Stack } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Switch } from "@orb/ui/switch";
import { Text } from "@orb/ui/text";
import type { KeyboardEvent, ReactElement, ReactNode, RefObject } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { DestructiveAction } from "#components";
import type { BooleanLabels, FactGroup, FactRow, RouteDeclared } from "#lib";
import { DIALOG_VERBS, FACT_GROUP_LABELS, FACT_GROUPS, factGroupId, factRowId } from "#lib";
import type { QuirkProvider } from "../lib/connection-fact-model.ts";
import { boundRefusal, PLAIN_BOOLEAN_LABELS, parseFactValue, quirkFactRows, setDraftOf, setSelection } from "../lib/connection-fact-model.ts";
import {
  ENDPOINT_QUIRKS_LABEL,
  FACT_ASSUMED_GLOSS,
  FACT_CHOOSE_PLACEHOLDER,
  FACT_CHOSEN_HINT,
  FACT_COUNT_HINT,
  FACT_RESET_VERB,
  FACT_SET_PLACEHOLDER,
  FACT_TYPED_HINT,
  factGoToName,
  factOverrideName,
  factResetName,
  factSaveName,
  factYourValueName,
} from "../lib/credentials-names.ts";

export interface FactRowListProps {
  readonly rows: readonly FactRow[];
  /** Writes in flight — every control on the block goes non-interactive rather than racing itself. */
  readonly busy: boolean;
  readonly onOverride: (row: FactRow, value: unknown) => void;
  readonly onReset: (row: FactRow) => void;
  /** What the server said about the last change to one row, drawn under that row, where focus returns after it. */
  readonly note?: FactRowNote | undefined;
  /** Registers each row's node by path, so the editor can hand focus back to the row a change closed over. */
  readonly rowRef?: FactRowRef | undefined;
  /** Moves focus to the row at this path: a row's pointer to the row it depends on. Absent ⇒ no row offers one. */
  readonly onSeeAlso?: ((path: string) => void) | undefined;
}

/** Called with a row's path and its node on mount, and with `null` on unmount. */
type FactRowRef = (path: string, node: HTMLElement | null) => void;

/** A line under one fact row, keyed by the row's `path`. */
export interface FactRowNote {
  readonly path: string;
  readonly content: ReactNode;
}

/** What to do about an assumed row, said once above the list when any row is one, so no row repeats it. */
export function AssumedRowsGloss({ rows }: { readonly rows: readonly FactRow[] }): ReactElement | null {
  return rows.some((row) => row.estimated === true) ? <Text voice="gloss">{FACT_ASSUMED_GLOSS}</Text> : null;
}

/** A titled block of fact rows. It is a group named by its visible label, so a reader who tabs into one of its rows
 *  hears which block the row belongs to. A fact group's block registers under {@link factGroupId}, focusable by
 *  script only, so a door that names the group lands on it. */
export function FactBlock({
  label,
  gloss,
  children,
  group,
  rowRef,
}: {
  readonly label: string;
  readonly gloss: string;
  readonly children: ReactNode;
  readonly group?: FactGroup | undefined;
  readonly rowRef?: FactRowRef | undefined;
}): ReactElement {
  const labelId = useId();
  const grouped = group !== undefined;
  return (
    <Stack
      aria-labelledby={labelId}
      data-fact-group={group}
      data-slot={grouped ? "connection-fact-group" : undefined}
      focusTarget={grouped}
      gap="tight"
      ref={grouped ? (node): void => rowRef?.(factGroupId(group), node) : undefined}
      role="group"
      tabIndex={grouped ? -1 : undefined}
    >
      <Text id={labelId} voice="label">
        {label}
      </Text>
      <Text voice="gloss">{gloss}</Text>
      {children}
    </Stack>
  );
}

export function FactRowList({ rows, busy, onOverride, onReset, note, rowRef, onSeeAlso }: FactRowListProps): ReactElement {
  return (
    <Grid cols="factTrack" gap="row" data-slot="connection-fact-list">
      {rows.map((row) => (
        <FactRowView
          key={factRowId(row.keys)}
          row={row}
          busy={busy}
          onOverride={onOverride}
          onReset={onReset}
          note={note?.path === factRowId(row.keys) ? note : undefined}
          onSeeAlso={onSeeAlso}
          rowRef={rowRef}
        />
      ))}
    </Grid>
  );
}

function FactRowView({ row, busy, onOverride, onReset, note, rowRef, onSeeAlso }: { readonly row: FactRow } & Omit<FactRowListProps, "rows">): ReactElement {
  const [editing, setEditing] = useState(false);
  const lineId = useId();
  const valueId = `${lineId}-value`;
  const needsId = `${lineId}-needs`;
  const inactiveId = `${lineId}-inactive`;
  const overrideButton = useRef<HTMLButtonElement>(null);
  const leftByCancel = useRef(false);
  const { edit } = row;
  // Override stays disabled while the editor is open, so focus returns to it only once the editor has closed.
  useEffect(() => {
    if (!editing && leftByCancel.current) {
      leftByCancel.current = false;
      overrideButton.current?.focus();
    }
  }, [editing]);

  const details = hasLines(row, note, onSeeAlso) || editing;
  return (
    // The row spans the list's three tracks and re-exposes them, so its value starts at the list's one value edge. Below
    // the container step the tracks fold to one column: the mono key takes its own line, the value and source follow,
    // and the action moves to a right-aligned line of its own.
    // Focusable by script only: a confirm that closes over this row returns focus to the row, not to its first button.
    <Grid
      align="start"
      className="col-span-full grid-cols-subgrid"
      data-slot="connection-fact-row"
      data-fact={factRowId(row.keys)}
      data-overridden={row.overridden}
      gapBlock="tight"
      minWidth="shrinks"
      ref={(node): void => rowRef?.(factRowId(row.keys), node)}
      tabIndex={-1}
    >
      <Text voice="code">{row.name}</Text>
      <Stack data-slot="connection-fact-value" minWidth="shrinks" gap="tight">
        <Text id={valueId} tone={valueTone(row)} voice="label">
          {row.value}
        </Text>
        <Text voice="gloss">{row.source}</Text>
      </Stack>
      <Row endBelow="cq-32" gap="field">
        {edit.kind === "switch" ? (
          // The switch is the whole control: on declares the capability, off removes the declaration, so it needs no editor and no Reset.
          // A write in flight makes it read-only, not disabled: a disabled switch drops keyboard focus to the page, and Space could not undo the change.
          // The switch says its state; the value line and what the row needs are its description.
          // A row another switch makes do nothing is disabled, with the reason under it as its first description.
          <Switch
            aria-describedby={[...(row.inactive === undefined ? [] : [inactiveId]), valueId, ...(row.needs === undefined ? [] : [needsId])].join(" ")}
            aria-label={row.name}
            checked={row.draft === "true"}
            className="shrink-0"
            disabled={row.inactive !== undefined}
            readOnly={busy}
            onCheckedChange={(checked): void => (checked ? onOverride(row, edit.on) : onReset(row))}
          />
        ) : null}
        {row.overridden && edit.kind !== "switch" ? (
          <DestructiveAction
            confirm={{ confirmLabel: FACT_RESET_VERB, description: "Your override is removed.", title: `Reset ${row.name}?` }}
            onConfirm={(): void => onReset(row)}
            trigger={
              <Button aria-label={factResetName(row.name)} disabled={busy} variant="ghost" size="sm">
                {FACT_RESET_VERB}
              </Button>
            }
          />
        ) : null}
        {row.overridden || row.setElsewhere === true || edit.kind === "switch" ? null : (
          // Disabled while the editor is open or a write is in flight, yet focusable: native `disabled` drops focus to the page, so
          // Enter on Override would leave a keyboard user with nowhere for Esc to land.
          <Button
            aria-label={factOverrideName(row.name)}
            disabled={busy || editing}
            focusableWhenDisabled={true}
            variant="ghost"
            onClick={(): void => setEditing(true)}
            ref={overrideButton}
            size="sm"
          >
            Override
          </Button>
        )}
      </Row>
      {details ? (
        // What the row needs, the server's note and the open editor read across the whole row, under all three tracks.
        <Stack className="col-span-full" gap="tight">
          <RowLines inactiveId={inactiveId} needsId={needsId} note={note} onSeeAlso={onSeeAlso} row={row} />
          {editing ? (
            <FactOverrideEditor
              row={row}
              busy={busy}
              onCancel={(): void => {
                leftByCancel.current = true;
                setEditing(false);
              }}
              onCommit={(value): void => {
                setEditing(false);
                onOverride(row, value);
              }}
            />
          ) : null}
        </Stack>
      ) : null}
    </Grid>
  );
}

// An override reads in the info tone, unless another row makes it do nothing: an inactive value never reads as live.
function valueTone(row: FactRow): "info" | undefined {
  return row.overridden && row.inactive === undefined ? "info" : undefined;
}

/** Whether a row draws lines under its tracks: what it needs, its pointer to the row it depends on, or the server's note. */
function hasLines(row: FactRow, note: FactRowNote | undefined, onSeeAlso: FactRowListProps["onSeeAlso"]): boolean {
  return (
    row.needs !== undefined ||
    row.caveat !== undefined ||
    row.inactive !== undefined ||
    (row.seeAlso !== undefined && onSeeAlso !== undefined) ||
    note !== undefined
  );
}

/** The lines under a row: what it needs, why and where it points at the row it depends on, and the server's note. */
function RowLines({
  row,
  inactiveId,
  needsId,
  note,
  onSeeAlso,
}: {
  readonly row: FactRow;
  readonly inactiveId: string;
  readonly needsId: string;
  readonly note: FactRowNote | undefined;
  readonly onSeeAlso: FactRowListProps["onSeeAlso"];
}): ReactElement {
  const { needs, caveat, seeAlso, inactive } = row;
  return (
    <>
      {inactive === undefined ? null : (
        <Text id={inactiveId} voice="gloss">
          {inactive}
        </Text>
      )}
      {caveat === undefined ? null : <Text voice="gloss">{caveat}</Text>}
      {needs === undefined ? null : (
        <Text id={needsId} voice="gloss">
          {needs}
        </Text>
      )}
      {seeAlso === undefined || onSeeAlso === undefined ? null : (
        <Row align="center" gap="field" wrap={true}>
          <Text voice="gloss">{seeAlso.why}</Text>
          <InlineAction aria-label={factGoToName(seeAlso.name)} onClick={(): void => onSeeAlso(seeAlso.path)} step="label" variant="link">
            {seeAlso.name}
          </InlineAction>
        </Row>
      )}
      {note?.content}
    </>
  );
}

/** The revealed editor — one control per {@link FactEdit} kind, seeded with the resolved value. */
function FactOverrideEditor({
  row,
  busy,
  onCommit,
  onCancel,
}: {
  readonly row: FactRow;
  readonly busy: boolean;
  readonly onCommit: (value: unknown) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const [draft, setDraft] = useState(row.draft);
  const refusal = boundRefusal(row.edit, draft);
  // Esc leaves the editor, unless it is the key that closes the open list of a select inside it.
  const leaveOnEscape = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.stopPropagation();
      onCancel();
    }
  };

  return (
    <Row align="end" gap="field" onKeyDown={leaveOnEscape} stackBelow="cq-32" alignBelow="stretch-cq-32">
      <Stack minWidth="shrinks" grow="fill" gap="tight">
        <FactEditControl edit={row.edit} label={factYourValueName(row.name)} value={draft} onChange={setDraft} />
        {refusal === null ? (
          <Text voice="gloss">{editHint(row.edit)}</Text>
        ) : (
          <Text tone="destructive" role="alert" voice="gloss">
            {refusal}
          </Text>
        )}
      </Stack>
      <Row className="shrink-0" endBelow="cq-32" gap="field">
        <Button variant="ghost" onClick={onCancel} size="sm">
          {DIALOG_VERBS.cancel}
        </Button>
        <Button
          aria-label={factSaveName(row.name)}
          disabled={busy || refusal !== null || isUnsaveable(row, draft)}
          onClick={(): void => onCommit(parseFactValue(row.edit, draft))}
          size="sm"
        >
          {DIALOG_VERBS.save}
        </Button>
      </Row>
    </Row>
  );
}

/** A set fact may be saved empty (a stated empty set), so it only waits for a change from what it opened on; any other fact waits for an answer. */
function isUnsaveable(row: FactRow, draft: string): boolean {
  return row.edit.kind === "set" ? draft === row.draft : draft.trim() === "";
}

function booleanItems(labels: BooleanLabels): readonly { readonly label: string; readonly value: string }[] {
  return [
    { label: labels.yes, value: "true" },
    { label: labels.no, value: "false" },
  ];
}

function FactEditControl({
  edit,
  label,
  value,
  onChange,
}: {
  readonly edit: FactRow["edit"];
  readonly label: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
}): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // The editor opens from a press on Override, which then goes disabled: the control takes focus, so a keyboard user types at once and Esc reaches the editor.
  useEffect(() => {
    (input.current ?? trigger.current)?.focus();
  }, []);
  if (edit.kind === "boolean") {
    return <FactSelect items={booleanItems(edit.labels ?? PLAIN_BOOLEAN_LABELS)} label={label} onChange={onChange} triggerRef={trigger} value={value} />;
  }
  if (edit.kind === "enum") {
    return (
      <FactSelect
        items={edit.options.map((option) => ({ label: edit.labelOf?.(option) ?? option, value: option }))}
        label={label}
        onChange={onChange}
        triggerRef={trigger}
        value={value}
      />
    );
  }
  if (edit.kind === "choice") {
    return (
      <FactSelect
        items={edit.choices.map((choice) => ({ label: choice.label, value: choice.label }))}
        label={label}
        onChange={onChange}
        triggerRef={trigger}
        value={value}
      />
    );
  }
  if (edit.kind === "set") {
    return (
      <FactSelect
        items={edit.members}
        label={label}
        multiple={true}
        onChange={(chosen): void => onChange(setDraftOf(edit, chosen))}
        triggerRef={trigger}
        value={setSelection(value)}
      />
    );
  }
  return (
    <Field label={label}>
      <Input
        autoComplete="off"
        ref={input}
        inputMode={edit.kind === "number" && edit.count !== true ? "numeric" : "text"}
        onChange={(event): void => onChange(event.target.value)}
        value={value}
      />
    </Field>
  );
}

type FactSelectProps = {
  readonly items: readonly { readonly label: string; readonly value: string }[];
  readonly label: string;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
} & (
  | { readonly multiple?: false; readonly value: string; readonly onChange: (next: string) => void }
  | { readonly multiple: true; readonly value: string[]; readonly onChange: (next: string[]) => void }
);

/** One select for every closed fact: single for a boolean, an enum or a choice, multiple for a set. */
function FactSelect(props: FactSelectProps): ReactElement {
  const { items, label, triggerRef } = props;
  return (
    <Field label={label}>
      {props.multiple === true ? (
        <Select
          aria-label={label}
          items={items}
          multiple={true}
          onValueChange={props.onChange}
          placeholder={FACT_SET_PLACEHOLDER}
          triggerRef={triggerRef}
          value={props.value}
        />
      ) : (
        // An unset fact opens with nothing chosen, so Save waits for the user's own choice.
        <Select
          aria-label={label}
          items={items}
          onValueChange={(next): void => props.onChange(next ?? "")}
          placeholder={FACT_CHOOSE_PLACEHOLDER}
          triggerRef={triggerRef}
          value={props.value === "" ? null : props.value}
        />
      )}
    </Field>
  );
}

function editHint(edit: FactRow["edit"]): string {
  if (edit.kind === "list") {
    return "Comma-separated, in the order the server sends them.";
  }
  if (edit.kind === "number" && edit.count === true) {
    return FACT_COUNT_HINT;
  }
  if (edit.kind === "number") {
    return "A number. What you type here is what we believe about this server.";
  }
  return edit.kind === "text" ? FACT_TYPED_HINT : FACT_CHOSEN_HINT;
}

/** "Endpoint quirks" — the `features` block's rows, or nothing when the fold has none to show. */
export function QuirksBlock({
  provider,
  declared,
  busy,
  onOverride,
  onReset,
  note,
  onSeeAlso,
  rowRef,
}: {
  readonly note?: FactRowNote | undefined;
  readonly rowRef?: FactRowRef | undefined;
  readonly provider: QuirkProvider;
  readonly declared: RouteDeclared | null;
  readonly busy: boolean;
  readonly onOverride: (row: FactRow, value: unknown) => void;
  readonly onReset: (row: FactRow) => void;
  readonly onSeeAlso?: ((path: string) => void) | undefined;
}): ReactElement | null {
  const rows = quirkFactRows(provider, declared?.features);
  if (rows.length === 0) {
    return null;
  }
  const listProps = { busy, note, onOverride, onReset, onSeeAlso, rowRef };
  return (
    <FactBlock
      gloss="How this kind of server behaves, and where each answer came from. Read-only: override a line only when this box differs from the others of its kind."
      label={ENDPOINT_QUIRKS_LABEL}
    >
      {/* A group break is wider than a row break, so a group's heading binds to the rows under it, not the row above. */}
      <Stack gap="block">
        <FactRowList {...listProps} rows={rows.filter((row) => row.group === undefined)} />
        {FACT_GROUPS.map((group) => {
          const grouped = rows.filter((row) => row.group === group);
          return grouped.length === 0 ? null : (
            // The rows that only work together read under one heading, so a reader looking for why one did nothing finds the others.
            <FactBlock gloss={FACT_GROUP_LABELS[group].gloss} group={group} key={group} label={FACT_GROUP_LABELS[group].label} rowRef={rowRef}>
              <FactRowList {...listProps} rows={grouped} />
            </FactBlock>
          );
        })}
      </Stack>
    </FactBlock>
  );
}
