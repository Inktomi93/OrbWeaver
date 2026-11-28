// The full-fidelity entry editor — an AUTOSAVE editor binding every contract field of a world_entries
// row, including the at-depth injection opt-in (depth+role reveal only when enabled; `position` is moot
// once injecting since the entry leaves the system half). The metadata blob's unknown keys (ST-imported)
// are preserved by the save mapper. Delete lives here behind an AlertDialog; on delete the surface clears
// the entry selection.
//
// The editor rides the D78 session boundary (`EntryForm`), mounted at MODULE scope (stable component
// identity, §13.1). The boundary OWNS the entity key: it keys its private Session by `entityId`, so a
// switch to another entry with the editor open is a full teardown/remount seeded from the new entry's row.
// This matters HERE specifically — the book's entry list mounts many entries and the surface swaps the
// `entry` prop on the SAME `EntryEditor` instance (no route/component remount), so without the boundary the
// frozen FormApi would survive an entry switch and one keystroke could autosave entry A's fields into entry
// B (the F1 class, D78). Autosave everywhere (D66 A4 / north-star §7): no
// Save/Discard — the header carries the shared AutosaveStatus (Saved / Saving… / Save failed — Retry) where
// Save used to be. The required title (`min(1)`) never spam rejects: the boundary's driver gates on
// `form.state.isValid`, so a half-typed field simply doesn't autosave until it's valid. Content may be empty: a new
// entry starts empty, and an entry with no text is not sent to the model.
//
// DRAFT MIRROR WIRED (#73, owner-ruled 2026-08-15, HIGH tier — free-prose `content`/`description` plus
// the keyword-chip list). This AMENDS the §13.4 obligation-5 default ("on an AUTOSAVE form the
// confirmed server row IS the mirror") for this surface specifically — the same owner exception as the
// character editor; see `character-editor-surface.tsx`'s header for the full citation of why the
// premise doesn't hold across a reload/crash mid-debounce.

import type { WorldEntryId } from "@orb/kit/ids";
import { ENTRY_POSITIONS, ENTRY_SCOPE_MODES, inertActivationFields } from "@orb/kit/world-info";
import { Button } from "@orb/ui/button";
import { Combobox } from "@orb/ui/combobox";
import { Field } from "@orb/ui/field";
import { Icon, Trash } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import type { SelectItems } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { DestructiveAction, EditorPage } from "#components";
import { useInvalidation, useTRPC } from "#data";
import type { AutosaveSession } from "#forms/editor";
import { AutosaveStatus, createAutosaveEntityForm } from "#forms/editor";
import { deleteConfirmTitle, MESSAGE_ROLE_ITEMS } from "#lib";
import { useRemoveWorldEntry, useUpdateWorldEntry } from "../hooks/use-world-info-mutations.ts";
import { entryDraftStore } from "../lib/entry-draft-store.ts";
import type { EntryFormValues, WorldEntry } from "../lib/entry-editor-model.ts";
import { entryFormFromEntity, entryUpdateInputFromForm, NEW_ENTRY_FORM } from "../lib/entry-editor-model.ts";
import {
  WORLD_INFO_DEPTH_SWITCH_NAME,
  WORLD_INFO_ENTRY_CONTENT_NAME,
  WORLD_INFO_ENTRY_DEPTH_NAME,
  WORLD_INFO_ENTRY_NOTE_NAME,
  WORLD_INFO_ENTRY_PLACEMENT_NAME,
  WORLD_INFO_ENTRY_ROLE_NAME,
  WORLD_INFO_ENTRY_SOURCE_NAME,
  WORLD_INFO_ENTRY_TITLE_NAME,
  WORLD_INFO_FIRE_MODE_NAME,
  WORLD_INFO_KEYWORD_TRIGGERS_NAME,
  WORLD_INFO_PLACEMENT_HINT,
  WORLD_INFO_POSITION_LABELS,
  WORLD_INFO_PRIORITY_NAME,
  worldInfoEntryDeleteName,
  worldInfoEntrySpanText,
} from "../lib/world-info-names.ts";

// The contract cap on `keys` (contracts/world-info KEYS_MAX) — the chip picker enforces it too.
const KEYS_MAX = 500;

// The entry session-boundary autosave form (D78). Module-scope so both the boundary and its keyed Session
// have stable identities; the boundary owns the entity key (keyed by entry id), so an entry switch remounts
// the form. No module `config.save`: the persist fn closes over the live tRPC client (a React-context value
// unreachable at module scope) — the surface supplies `save` per-instance.
const EntryForm = createAutosaveEntityForm<EntryFormValues, WorldEntryId>({ defaultValues: NEW_ENTRY_FORM, draft: entryDraftStore });

const SCOPE_MODE_LABELS: Record<(typeof ENTRY_SCOPE_MODES)[number], string> = {
  auto: "Auto: keyword if it has keys, always if not",
  always: "Always: fires every turn, keys ignored",
  keyword: "Keyword: fires only when a key matches",
};
const SCOPE_MODE_ITEMS: SelectItems = ENTRY_SCOPE_MODES.map((value) => ({
  value,
  label: SCOPE_MODE_LABELS[value],
}));

const POSITION_ITEMS: SelectItems = ENTRY_POSITIONS.map((value) => ({
  value,
  label: WORLD_INFO_POSITION_LABELS[value],
}));

export interface EntryEditorProps {
  readonly entry: WorldEntry;
  /** Clear the entry selection after a delete (the surface's writer seam → back to the entry list). */
  readonly onDeleted: (id: WorldEntryId) => void;
}

/** The autosave editor for one lore entry (every field + delete), mounted through the session boundary. */
export function EntryEditor({ entry, onDeleted }: EntryEditorProps): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const update = useUpdateWorldEntry({ trpc, invalidation });

  // The persist fn closes over the entry's existing metadata blob so unknown ST-imported keys ride through.
  const save = async (values: EntryFormValues): Promise<unknown> =>
    update.mutateAsync({
      entryId: entry.id,
      input: entryUpdateInputFromForm(values, entry.metadata),
    });

  return (
    <EntryForm entityId={entry.id} serverValues={entryFormFromEntity(entry)} save={save}>
      {(session): ReactElement => <EntryEditorBody entry={entry} session={session} onDeleted={onDeleted} />}
    </EntryForm>
  );
}

interface EntryEditorBodyProps {
  readonly entry: WorldEntry;
  readonly session: AutosaveSession<EntryFormValues>;
  readonly onDeleted: (id: WorldEntryId) => void;
}

/** The form-bearing editor body — remounted per entry by the boundary's keyed Session. */
function EntryEditorBody({ entry, session, onDeleted }: EntryEditorBodyProps): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const remove = useRemoveWorldEntry({ trpc, invalidation });
  const { form } = session;

  return (
    <EditorPage gap="block">
      <Row gap="field" align="center" justify="between" wrap={true}>
        {/* Converted #582 (the #573 near-kicker ruling: "takes semibold and becomes one"): a caps-micro
            group name, byte-identical to `kicker` once the weight axis is corrected regular→semibold. */}
        <Text voice="kicker">Entry</Text>
        <Row gap="field" align="center" wrap={true}>
          {/* Autosave everywhere (§7): the live status stands where Save used to. */}
          <AutosaveStatus state={session.status} onRetry={session.retrySave} />
          <DeleteEntryAction
            title={entry.title}
            // The editor closes when the entry is GONE, not when the delete is SENT (#1501). Back to back,
            // a rejected delete still tore down the editor — so the entry survived, the reader was ejected
            // from it, and the only trace was a toast over a list that still had the row.
            onDelete={(): void => {
              remove.mutate({ entryId: entry.id }, { onSuccess: (): void => onDeleted(entry.id) });
            }}
          />
        </Row>
      </Row>

      <form.AppField name="title">
        {(field): ReactElement => (
          <field.TextField
            label={WORLD_INFO_ENTRY_TITLE_NAME}
            hint="A short label for the entry list. Never injected into the prompt."
            placeholder="Entry title"
          />
        )}
      </form.AppField>

      <form.AppField name="content">
        {(field): ReactElement => (
          <field.TextareaField
            label={WORLD_INFO_ENTRY_CONTENT_NAME}
            description="The lore text spliced into the prompt when this entry fires. An entry with no text is not sent."
            placeholder="What the model should know…"
            rows={6}
          />
        )}
      </form.AppField>

      <form.AppField name="description">
        {(field): ReactElement => (
          <field.TextareaField
            label={WORLD_INFO_ENTRY_NOTE_NAME}
            description="A note for you. It shows in the list and is never sent to the model."
            placeholder="Optional"
            rows={2}
          />
        )}
      </form.AppField>

      {/* Keyword triggers — the built free-text chip Combobox (no `items`: pure free-text entry). */}
      <form.Subscribe selector={(state): readonly string[] => state.values.keys}>
        {(keys): ReactElement => (
          <Field
            label={WORLD_INFO_KEYWORD_TRIGGERS_NAME}
            description="Enter or comma commits a keyword. Matched case-insensitively, whole-word, against recent messages."
          >
            {/* No `aria-label` (#1621, the Combobox family): the chip input is the Field's sole
                `Field.Control`, so the label reaches it through Base UI's `aria-labelledby`, which outranks
                the attribute — it was the same string, unreachable. A
                `getByLabel("Keyword triggers")` read resolves identically. Measured per family. */}
            <Combobox
              value={keys}
              maxItems={KEYS_MAX}
              placeholder="Type a keyword, then Enter"
              onValueChange={(next): void => form.setFieldValue("keys", next)}
            />
          </Field>
        )}
      </form.Subscribe>

      <Row gap="block" align="start" wrap={true}>
        <form.AppField name="enabled">
          {(field): ReactElement => <field.SwitchField label="Enabled" hint="A disabled entry never fires, even when its keywords match." />}
        </form.AppField>
        <form.AppField name="ignoreBudget">
          {(field): ReactElement => (
            <field.SwitchField label="Always include" hint="Bypass the per-turn world-info token budget: must-have lore that's never dropped." />
          )}
        </form.AppField>
      </Row>

      <Row gap="block" align="start" wrap={true}>
        <form.AppField name="priority">
          {(field): ReactElement => (
            <field.NumberField label={WORLD_INFO_PRIORITY_NAME} hint="Higher sorts first and injects earlier when the budget is tight." />
          )}
        </form.AppField>
        <form.AppField name="scopeMode">
          {(field): ReactElement => <field.SelectField label={WORLD_INFO_FIRE_MODE_NAME} items={SCOPE_MODE_ITEMS} />}
        </form.AppField>
      </Row>

      {/* At-depth injection opt-in — depth/role reveal only when on; `position` shows only when OFF (an
          injected entry leaves the system half, so the WI anchor bucket is moot). */}
      <form.AppField name="injectEnabled">
        {(field): ReactElement => (
          <field.SwitchField label={WORLD_INFO_DEPTH_SWITCH_NAME} hint="Splice this entry into the chat history at a depth instead of the system prompt." />
        )}
      </form.AppField>
      <form.Subscribe selector={(state): boolean => state.values.injectEnabled}>
        {(injectEnabled): ReactElement =>
          injectEnabled ? (
            <Row gap="field" align="start" wrap={true}>
              <form.AppField name="injectDepth">{(field): ReactElement => <field.NumberField label={WORLD_INFO_ENTRY_DEPTH_NAME} min={0} />}</form.AppField>
              <form.AppField name="injectRole">
                {(field): ReactElement => <field.SelectField label={WORLD_INFO_ENTRY_ROLE_NAME} items={MESSAGE_ROLE_ITEMS} />}
              </form.AppField>
            </Row>
          ) : (
            <form.AppField name="position">
              {(field): ReactElement => (
                <field.SelectField label={WORLD_INFO_ENTRY_PLACEMENT_NAME} description={WORLD_INFO_PLACEMENT_HINT} items={POSITION_ITEMS} />
              )}
            </form.AppField>
          )
        }
      </form.Subscribe>

      <InertActivationList metadata={entry.metadata} />
      <SourceSpanNote metadata={entry.metadata} />
    </EditorPage>
  );
}

/** Where a rule-written entry came from: the chat message range its writer recorded. Renders nothing for an entry no rule wrote from a chat. */
function SourceSpanNote({ metadata }: { readonly metadata: WorldEntry["metadata"] }): ReactElement | null {
  const span = metadata?.provenance?.span;
  if (span === undefined) {
    return null;
  }
  return (
    <Stack aria-label={WORLD_INFO_ENTRY_SOURCE_NAME} data-slot="entry-source" gap="tight" role="group">
      <Text voice="label">{WORLD_INFO_ENTRY_SOURCE_NAME}</Text>
      <Text voice="gloss">{worldInfoEntrySpanText(span.fromSeq, span.throughSeq)}</Text>
    </Stack>
  );
}

/** One kept value, readable: a list or object as JSON, anything else as its string. */
function formatInertValue(value: unknown): string {
  return typeof value === "object" && value !== null ? JSON.stringify(value) : String(value);
}

/** The SillyTavern activation settings this entry carries that Orbweaver stores untouched and does not
 *  apply (owner ruling: keep every field, show it as kept and not active yet). Read-only; the save mapper
 *  preserves them, so nothing here is editable. Renders nothing for an entry that carries none. */
function InertActivationList({ metadata }: { readonly metadata: WorldEntry["metadata"] }): ReactElement | null {
  const kept = inertActivationFields(metadata);
  if (kept.length === 0) {
    return null;
  }
  const title = "Kept from SillyTavern, not active yet";
  return (
    <Stack aria-label={title} data-slot="inert-activation" gap="tight" role="group">
      <Text voice="label">{title}</Text>
      <Text voice="gloss">These activation settings came with the import. Orbweaver keeps them on the entry untouched and does not apply them yet.</Text>
      <Stack gap="tight" role="list">
        {kept.map(({ field, value }) => (
          <Text key={field} role="listitem" voice="gloss">
            {field}: {formatInertValue(value)}
          </Text>
        ))}
      </Stack>
    </Stack>
  );
}

/** The delete affordance (a destructive kebab-free inline button → AlertDialog confirm). `onDelete` MAY
 *  return a promise (#1563b, widened #1632): `ConfirmDialog.onConfirm` awaits it and becomes the retry
 *  surface. `() => void` accepted an async handler anyway, so the type contradicted the behaviour. */
function DeleteEntryAction({ title, onDelete }: { readonly title: string; readonly onDelete: () => void | Promise<void> }): ReactElement {
  return (
    <DestructiveAction
      confirm={{ confirmLabel: "Delete", title: deleteConfirmTitle(title) }}
      onConfirm={onDelete}
      trigger={
        <Button variant="ghost" size="sm" aria-label={worldInfoEntryDeleteName(title)}>
          <Icon icon={Trash} size="sm" />
        </Button>
      }
    />
  );
}
