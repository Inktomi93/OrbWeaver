// The preset deck's Words section (D358): one place for a preset's words. The lists it attaches by name are chips, each
// saying its effect, a name the library no longer holds saying so in the danger tone; the slop list is one row with its
// own gloss; the preset's own phrases are rows in the entry-list anatomy, each with what the Chat connection does with it
// and a door to move it into a list. On a metered service one line says none of it is used there (D68, carve-out for
// D358), and nothing hides: an attachment outlives a connection switch.

import type { WordEntry } from "@orb/contracts/word-lists";
import { WORD_EFFECT_DEFAULT, WORD_LISTS_ATTACHED_MAX, WORD_PHRASE_MAX, wordPhraseKey } from "@orb/contracts/word-lists";
import { Button } from "@orb/ui/button";
import type { ComboboxChipDetail } from "@orb/ui/combobox";
import { Combobox } from "@orb/ui/combobox";
import { EmptyState } from "@orb/ui/empty-state";
import { Field } from "@orb/ui/field";
import { ExternalLink, Icon, Type } from "@orb/ui/icons";
import { Input } from "@orb/ui/input";
import { Row, Section, Stack } from "@orb/ui/layout";
import { MenuItem } from "@orb/ui/menu";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement, ReactNode, Ref } from "react";
import { useState } from "react";
import { useCreateWordList, useInvalidation, useTRPC, useUpdateWordList, useWordStatus } from "#data";
import {
  antislopSlopLine,
  isRiskyEffect,
  notify,
  WORD_EXTRAS_MAX,
  WORD_LISTS_GROUP_ID,
  WORD_MOVE_NEW_LIST_NAME,
  WORDS_ATTACH_EMPTY,
  WORDS_ATTACH_HINT,
  WORDS_ATTACH_NAME,
  WORDS_EXTRA_EDIT_TITLE,
  WORDS_EXTRA_PHRASE_NAME,
  WORDS_EXTRA_SAVE_NAME,
  WORDS_EXTRAS_ADD_NAME,
  WORDS_EXTRAS_EMPTY,
  WORDS_EXTRAS_HEADING,
  WORDS_EXTRAS_HELPER,
  WORDS_METERED_NOTE,
  WORDS_MISSING_NOTE,
  WORDS_MOVE_TO_LIST_NAME,
  WORDS_OPEN_LIBRARY_NAME,
  WORDS_SECTION_KICKER,
  WORDS_SLOP_ANTISLOP_HINT,
  WORDS_SLOP_HINT,
  WORDS_SLOP_MISSING_BODY,
  WORDS_SLOP_NAME,
  WORDS_SLOP_NONE,
  wordEffectText,
  wordRiskLine,
  wordRiskOf,
  wordStatusLine,
  wordsListCreateName,
  wordsSlopMissingTitle,
} from "#lib";
import { openConfigTo, selectCollectionMember } from "#state";
import { EntryListEditor } from "./entry-list-editor.tsx";
import { FormDialog } from "./form-dialog.tsx";
import { RowActionsMenu } from "./row-actions-menu.tsx";
import { WordEffectControl } from "./word-effect-control.tsx";
import { NewListDialog } from "./word-list-name-dialog.tsx";

interface WordsSectionProps {
  /** Whether the Chat model takes word bias or banned phrases, so the attachment and the preset's own phrases apply. */
  readonly listsShown: boolean;
  /** Whether the Chat model takes a slop list. */
  readonly slopShown: boolean;
  readonly attached: readonly string[];
  readonly onAttachedChange: (next: readonly string[] | undefined) => void;
  readonly slopList: string | undefined;
  readonly onSlopListChange: (next: string | undefined) => void;
  /** The slop strength row the deck draws where the connection carries it, under the slop list. */
  readonly slopStrength: ReactNode;
  readonly extras: readonly WordEntry[];
  readonly onExtrasChange: (next: readonly WordEntry[] | undefined) => void;
  /** The section's landing target, where a notice's door to the preset's words lands. */
  readonly landingRef: Ref<HTMLDivElement>;
}

// Clearing to nothing writes the field away, since the preset refuses an empty list.
function orUndefined<T>(items: readonly T[]): readonly T[] | undefined {
  return items.length === 0 ? undefined : items;
}

export function WordsSection({
  listsShown,
  slopShown,
  attached,
  onAttachedChange,
  slopList,
  onSlopListChange,
  slopStrength,
  extras,
  onExtrasChange,
  landingRef,
}: WordsSectionProps): ReactElement {
  const trpc = useTRPC();
  const lists = useQuery(trpc.wordLists.list.queryOptions()).data;
  const status = useWordStatus(listsShown ? extras : []);
  const ready = status.state === "ready" ? status : undefined;
  return (
    <Section data-slot="preset-words" kicker={WORDS_SECTION_KICKER}>
      <Stack focusTarget={true} gap="block" ref={landingRef} tabIndex={-1}>
        {ready?.metered === true ? <Text voice="gloss">{WORDS_METERED_NOTE}</Text> : null}
        {listsShown ? (
          <AttachField
            attached={attached}
            // The slop field offers the create for its own missing name, so one name gets one create door.
            createdBySlop={slopShown && ready?.antislop !== true ? slopList : undefined}
            lists={lists}
            onChange={onAttachedChange}
          />
        ) : null}
        {slopShown ? (
          <Stack gap="field">
            <SlopField antislop={ready?.antislop === true} lists={lists} onChange={onSlopListChange} value={slopList} />
            {slopStrength}
          </Stack>
        ) : null}
        {listsShown ? (
          <ExtrasEditor
            extras={extras}
            onChange={onExtrasChange}
            statusLine={(phrase): string | undefined => {
              const one = ready?.byPhrase.get(phrase);
              return one === undefined ? undefined : wordStatusLine(one);
            }}
          />
        ) : null}
      </Stack>
    </Section>
  );
}

interface LibraryRow {
  readonly name: string;
  readonly effect: number;
}

function AttachField({
  attached,
  createdBySlop,
  lists,
  onChange,
}: {
  readonly attached: readonly string[];
  /** The slop list's name when the slop field offers its own create; this field offers none for it. */
  readonly createdBySlop: string | undefined;
  readonly lists: readonly LibraryRow[] | undefined;
  readonly onChange: (next: readonly string[] | undefined) => void;
}): ReactElement {
  const byName = new Map((lists ?? []).map((list) => [list.name, list]));
  // An attached name the library lacks gets the same create action the slop list's does, once per name.
  const missing = lists === undefined ? [] : attached.filter((name) => !byName.has(name));
  const creates = missing.filter((name) => name !== createdBySlop);
  const slopCreates = createdBySlop !== undefined && lists !== undefined && !byName.has(createdBySlop);
  // A name the library does not hold says so in its own text; a held one says its effect.
  const chipDetail = (name: string): ComboboxChipDetail | undefined => {
    const list = byName.get(name);
    if (lists === undefined) {
      return undefined;
    }
    return list === undefined ? { tone: "destructive", description: WORDS_MISSING_NOTE } : { description: wordEffectText(list.effect) };
  };
  return (
    <Field hint={WORDS_ATTACH_HINT} label={WORDS_ATTACH_NAME}>
      <Stack gap="tight">
        <Combobox
          chipDetail={chipDetail}
          freeText={false}
          items={(lists ?? []).map((list) => list.name)}
          maxItems={WORD_LISTS_ATTACHED_MAX}
          onValueChange={(next): void => onChange(orUndefined(next))}
          value={attached}
        />
        {creates.length === 0 ? null : (
          <Row align="center" gap="field" wrap={true}>
            {creates.map((name) => (
              <CreateMissingList key={name} name={name} />
            ))}
          </Row>
        )}
        {/* An empty library's door to the library only where no create door is on screen: one way to make a list per view. */}
        {lists !== undefined && lists.length === 0 && missing.length === 0 && !slopCreates ? (
          <Row align="center" gap="field" wrap={true}>
            <Text voice="gloss">{WORDS_ATTACH_EMPTY}</Text>
            <Button onClick={(): void => openConfigTo(WORD_LISTS_GROUP_ID)} size="sm" variant="ghost">
              {WORDS_OPEN_LIBRARY_NAME}
              <Icon icon={ExternalLink} size="xs" />
            </Button>
          </Row>
        ) : null}
      </Stack>
    </Field>
  );
}

const SLOP_NONE_VALUE = "";

function SlopField({
  value,
  lists,
  antislop,
  onChange,
}: {
  readonly value: string | undefined;
  readonly lists: readonly LibraryRow[] | undefined;
  readonly antislop: boolean;
  readonly onChange: (next: string | undefined) => void;
}): ReactElement {
  const names = (lists ?? []).map((list) => list.name);
  const missing = value !== undefined && lists !== undefined && !names.includes(value);
  const items = [
    { label: WORDS_SLOP_NONE, value: SLOP_NONE_VALUE },
    ...names.map((name) => ({ label: name, value: name })),
    ...(missing ? [{ label: `${value}, ${WORDS_MISSING_NOTE}`, value }] : []),
  ];
  return (
    <Stack gap="field">
      {/* An antislop proxy takes the list in every chat; the names rule is only Orbweaver's own push-down. */}
      <Field hint={antislop ? WORDS_SLOP_ANTISLOP_HINT : WORDS_SLOP_HINT} label={WORDS_SLOP_NAME}>
        <Select
          aria-label={WORDS_SLOP_NAME}
          items={items}
          onValueChange={(next): void => onChange(next === SLOP_NONE_VALUE || next === null ? undefined : next)}
          value={value ?? SLOP_NONE_VALUE}
        />
      </Field>
      {/* On a proxy the library's phrases are never sent, which changes what the pick means: said in view, not behind the hint. */}
      {antislop && value !== undefined ? <Text voice="gloss">{antislopSlopLine(value)}</Text> : null}
      {/* An antislop proxy holds the list by name itself; anywhere else a name the library lacks pushes nothing down. */}
      {missing && !antislop ? <MissingSlopList name={value} /> : null}
    </Stack>
  );
}

// Makes an empty library list under a name the preset holds, then opens it to fill.
function CreateMissingList({ name }: { readonly name: string }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const create = useCreateWordList({ trpc, invalidation });
  return (
    <Button
      loading={create.isPending}
      onClick={(): void =>
        create.mutate(
          { name, effect: WORD_EFFECT_DEFAULT, entries: [] },
          {
            onSuccess: (list): void => {
              openConfigTo(WORD_LISTS_GROUP_ID);
              selectCollectionMember(WORD_LISTS_GROUP_ID, list.id);
            },
          },
        )
      }
      size="sm"
      variant="outline"
    >
      {wordsListCreateName(name)}
    </Button>
  );
}

// The slop list's name with no library list behind it: said, with the list one press away under that name.
function MissingSlopList({ name }: { readonly name: string }): ReactElement {
  return (
    <EmptyState
      action={<CreateMissingList name={name} />}
      description={WORDS_SLOP_MISSING_BODY}
      icon={<Icon icon={Type} size="lg" />}
      title={wordsSlopMissingTitle(name)}
    />
  );
}

type ExtraEdit = { readonly kind: "new" } | { readonly kind: "row"; readonly index: number } | null;

function ExtrasEditor({
  extras,
  onChange,
  statusLine,
}: {
  readonly extras: readonly WordEntry[];
  readonly onChange: (next: readonly WordEntry[] | undefined) => void;
  readonly statusLine: (phrase: string) => string | undefined;
}): ReactElement {
  const [edit, setEdit] = useState<ExtraEdit>(null);
  const save = (entry: WordEntry, at: number | null): void => {
    onChange(at === null ? [...extras, entry] : extras.map((one, index) => (index === at ? entry : one)));
    setEdit(null);
  };
  return (
    <>
      <EntryListEditor
        addLabel={WORDS_EXTRAS_ADD_NAME}
        editIndex={edit?.kind === "row" ? edit.index : null}
        emptyText={WORDS_EXTRAS_EMPTY}
        getKey={(entry): string => wordPhraseKey(entry.phrase)}
        getRowActions={(entry, index): ReactElement => (
          <MoveExtraMenu entry={entry} onMoved={(): void => onChange(orUndefined(extras.filter((_, at) => at !== index)))} />
        )}
        getSubtitle={(entry): string => {
          const risk = isRiskyEffect(entry.effect) ? wordRiskOf(entry.phrase) : null;
          const lines = [wordEffectText(entry.effect), statusLine(entry.phrase), risk === null ? undefined : wordRiskLine(risk, entry.effect)];
          return lines.filter((line) => line !== undefined).join(" · ");
        }}
        getTitle={(entry): string => entry.phrase}
        heading={WORDS_EXTRAS_HEADING}
        helperText={WORDS_EXTRAS_HELPER}
        items={extras}
        onAdd={(): void => setEdit({ kind: "new" })}
        onEdit={(index): void => setEdit({ kind: "row", index })}
        onRemove={(index): void => onChange(orUndefined(extras.filter((_, at) => at !== index)))}
        renderEditor={(index): ReactElement => (
          <ExtraEditorDialog
            entry={extras[index]}
            key={index}
            onClose={(): void => setEdit(null)}
            onSave={(entry): void => save(entry, index)}
            others={extras.filter((_, at) => at !== index)}
          />
        )}
      />
      {edit?.kind === "new" && extras.length < WORD_EXTRAS_MAX ? (
        <ExtraEditorDialog entry={undefined} onClose={(): void => setEdit(null)} onSave={(entry): void => save(entry, null)} others={extras} />
      ) : null}
    </>
  );
}

/** One phrase of the preset's own: its words and its effect. A phrase the preset already holds is refused in place. */
function ExtraEditorDialog({
  entry,
  others,
  onSave,
  onClose,
}: {
  readonly entry: WordEntry | undefined;
  readonly others: readonly WordEntry[];
  readonly onSave: (entry: WordEntry) => void;
  readonly onClose: () => void;
}): ReactElement {
  const [phrase, setPhrase] = useState(entry?.phrase ?? "");
  const [effect, setEffect] = useState(entry?.effect ?? WORD_EFFECT_DEFAULT);
  const trimmed = phrase.trim();
  const taken = others.some((other) => wordPhraseKey(other.phrase) === wordPhraseKey(trimmed));
  return (
    <FormDialog
      closeButton={true}
      onOpenChange={(next): void => (next ? undefined : onClose())}
      open={true}
      submit={{ label: WORDS_EXTRA_SAVE_NAME, disabled: trimmed === "" || taken, onSubmit: (): void => onSave({ phrase: trimmed, effect }) }}
      title={WORDS_EXTRA_EDIT_TITLE}
    >
      <Stack gap="field">
        <Field error={taken ? "This preset already has that phrase." : undefined} label={WORDS_EXTRA_PHRASE_NAME}>
          <Input maxLength={WORD_PHRASE_MAX} onChange={(event): void => setPhrase(event.target.value)} value={phrase} />
        </Field>
        <WordEffectControl onCommit={setEffect} value={effect} />
      </Stack>
    </FormDialog>
  );
}

/** Move one of the preset's own phrases into a library list, which then holds it at the list's effect, or into a new list
 *  at the phrase's own effect. The preset keeps using it through an attachment. */
function MoveExtraMenu({ entry, onMoved }: { readonly entry: WordEntry; readonly onMoved: () => void }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const lists = useQuery(trpc.wordLists.list.queryOptions()).data ?? [];
  const update = useUpdateWordList({ trpc, invalidation });
  const create = useCreateWordList({ trpc, invalidation });
  const [naming, setNaming] = useState(false);
  const moved = (name: string): void => {
    onMoved();
    notify.success(`Moved “${entry.phrase}” to ${name}. Attach the list to keep using it here.`);
  };
  return (
    <>
      <RowActionsMenu label={`${WORDS_MOVE_TO_LIST_NAME} “${entry.phrase}”`} triggerSize="icon">
        {lists.map((list) => (
          <MenuItem key={list.id} onClick={(): void => update.mutate({ id: list.id, add: [entry.phrase] }, { onSuccess: (): void => moved(list.name) })}>
            {`${list.name} (${wordEffectText(list.effect)})`}
          </MenuItem>
        ))}
        <MenuItem onClick={(): void => setNaming(true)}>{WORD_MOVE_NEW_LIST_NAME}</MenuItem>
      </RowActionsMenu>
      <NewListDialog
        description={`“${entry.phrase}” moves into it at ${wordEffectText(entry.effect)}.`}
        onCreate={(name, outcome): void =>
          create.mutate(
            { name, effect: entry.effect, entries: [entry.phrase] },
            {
              onError: (failure): void => outcome.fail(failure.message),
              onSuccess: (): void => {
                outcome.close();
                moved(name);
              },
            },
          )
        }
        onOpenChange={setNaming}
        open={naming}
        pending={create.isPending}
      />
    </>
  );
}
