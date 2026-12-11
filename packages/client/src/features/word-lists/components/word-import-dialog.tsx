// The one import path (D358): a file the band's door read, into a new list or an existing one. The guessed format is one
// line with "Change"; what the import will do is read first (`wordLists.previewImport`) and shown before the button, and a
// replace that removes phrases asks once more. The dialog stays open on the result, which opens the list. A file the
// server cannot read keeps the dialog and its choices, with the server's reason in place.

import type {
  ImportWordsInput,
  ImportWordsPreview,
  ImportWordsResult,
  WordImportFormat,
  WordImportMode,
  WordImportSkip,
  WordListSummary,
} from "@orb/contracts/word-lists";
import { WORD_EFFECT_DEFAULT, WORD_IMPORT_FORMATS, WORD_IMPORT_MODES, WORD_IMPORT_SKIPS, WORD_LIST_NAME_MAX } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Field } from "@orb/ui/field";
import { Fieldset, FieldsetLegend } from "@orb/ui/fieldset";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import { RadioGroup, RadioGroupItem } from "@orb/ui/radio-group";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useState } from "react";
import { ConfirmDialog, DialogFailure, FormDialog, WordEffectControl } from "#components";
import { useImportWords, useInvalidation, useTRPC } from "#data";
import {
  phraseCount,
  WORD_IMPORT_CHANGE_FORMAT_NAME,
  WORD_IMPORT_EXISTING_LIST_NAME,
  WORD_IMPORT_FORMAT_LEGEND,
  WORD_IMPORT_HOW_NAME,
  WORD_IMPORT_INTO_LEGEND,
  WORD_IMPORT_MERGE_NAME,
  WORD_IMPORT_NEW_LIST_NAME,
  WORD_IMPORT_REPLACE_NAME,
  WORD_IMPORT_REPLACE_SUBMIT_NAME,
  WORD_IMPORT_SUBMIT_NAME,
  WORD_IMPORT_TARGET_NAME,
  WORD_IMPORT_TITLE,
  WORD_LIST_NAME_FIELD_NAME,
  WORD_LISTS_GROUP_ID,
} from "#lib";
import type { WordImportRequest } from "#state";
import { clearWordImportRequest, selectCollectionMember, useWordImportRequest } from "#state";
import { guessWordImportFormat, listNameFromFile, WORD_IMPORT_FORMAT_NAMES } from "../lib/word-import-format.ts";

/** Each skip in the result's words. Total over the skips, so a new one fails `tsc` until it has a name. */
const SKIP_WORDS = {
  duplicate: "already in the list or the file",
  blank: "blank",
  "too-long": "too long",
  pattern: "patterns a phrase list can't hold",
  unreadable: "unreadable",
} as const satisfies Record<WordImportSkip, string>;

const MODE_NAMES = { merge: WORD_IMPORT_MERGE_NAME, replace: WORD_IMPORT_REPLACE_NAME } as const satisfies Record<WordImportMode, string>;

const INTO_KINDS = ["new", "existing"] as const;
type IntoKind = (typeof INTO_KINDS)[number];

// Each skip, led by the verb in the line's tense: "Skips" before the import, "Skipped" after it.
function skipLine(skipped: ImportWordsPreview["skipped"], verb: "Skips" | "Skipped"): string | null {
  const parts = WORD_IMPORT_SKIPS.flatMap((skip) => (skipped[skip] === 0 ? [] : [`${String(skipped[skip])} ${SKIP_WORDS[skip]}`]));
  return parts.length === 0 ? null : `${verb} ${parts.join(", ")}.`;
}

/** What an import did, in one line: what it added to which list, what a replace removed, then each skip. */
function resultLine(result: ImportWordsResult): string {
  const lines = [
    `Added ${phraseCount(result.added)} to ${result.list.name}.`,
    result.removed === 0 ? null : `Removed ${phraseCount(result.removed)}.`,
    skipLine(result.skipped, "Skipped"),
  ];
  return lines.filter((line) => line !== null).join(" ");
}

/** The import the choices ask for, or `null` while they name no list. */
function importInputOf(text: string, format: WordImportFormat, choice: IntoState): ImportWordsInput | null {
  if (choice.intoKind === "new") {
    const name = choice.name.trim();
    return name === "" ? null : { format, text, into: { kind: "new", name, effect: choice.effect } };
  }
  return choice.existingId === undefined ? null : { format, text, into: { kind: "existing", id: choice.existingId, mode: choice.mode } };
}

/** The band's request, mounted once beside the rows; nothing renders until a file is picked. */
export function WordImportDialog(): ReactElement | null {
  const request = useWordImportRequest();
  // The library is read only once a file asks for the dialog, so a landing with no import pending reads nothing.
  return request === null ? null : <WordImportReady request={request} />;
}

function WordImportReady({ request }: { readonly request: WordImportRequest }): ReactElement | null {
  const trpc = useTRPC();
  const lists = useQuery(trpc.wordLists.list.queryOptions()).data;
  if (lists === undefined) {
    return null;
  }
  // Keyed by the request, so a second file starts from its own guesses.
  return <WordImportFlow key={`${request.fileName}:${String(request.text.length)}`} lists={lists} request={request} />;
}

function WordImportFlow({ request, lists }: { readonly request: WordImportRequest; readonly lists: readonly WordListSummary[] }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const runImport = useImportWords({ trpc, invalidation });
  const openTarget = lists.find((list) => list.id === request.into);
  const [format, setFormat] = useState<WordImportFormat>(guessWordImportFormat(request.fileName, request.text));
  const [intoKind, setIntoKind] = useState<IntoKind>(openTarget === undefined ? "new" : "existing");
  const [name, setName] = useState(listNameFromFile(request.fileName));
  const [effect, setEffect] = useState(WORD_EFFECT_DEFAULT);
  const [existingId, setExistingId] = useState(openTarget?.id ?? lists[0]?.id);
  const [mode, setMode] = useState<WordImportMode>("merge");
  const [runError, setRunError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<{ readonly listId: WordListId; readonly line: string } | null>(null);
  const [sent, setSent] = useState(false);

  const target = lists.find((list) => list.id === existingId);
  const input = importInputOf(request.text, format, { intoKind, name, effect, existingId: target?.id, mode });

  // The preview is a read of the choices as they stand: it re-asks whenever one changes, and writes nothing. It stops
  // asking once the import is sent: the write's own bus event, which can land before the import's answer, would refetch
  // it, and a new list's preview then answers that the list exists. Disabled rather than skipped, so it keeps its last read.
  const preview = useQuery({
    ...trpc.wordLists.previewImport.queryOptions(input ?? skipToken),
    enabled: !sent,
    retry: false,
  });
  const read = input === null ? null : (preview.data ?? null);
  const error = runError ?? (preview.error === null ? null : preview.error.message);

  const commit = (): void => {
    if (input === null) {
      return;
    }
    setSent(true);
    runImport.mutate(input, {
      onSuccess: (result): void => {
        setDone({ listId: result.list.id, line: resultLine(result) });
      },
      onError: (failure): void => {
        setSent(false);
        setRunError(failure.message);
      },
    });
  };
  const removes = intoKind === "existing" && mode === "replace" && read !== null && read.removed > 0;

  if (done !== null) {
    return <ImportDone line={done.line} listId={done.listId} />;
  }

  return (
    <>
      <FormDialog
        closeButton={true}
        description={request.fileName}
        onOpenChange={(next): void => (next ? undefined : clearWordImportRequest())}
        open={true}
        submit={{
          label: removes ? WORD_IMPORT_REPLACE_SUBMIT_NAME : WORD_IMPORT_SUBMIT_NAME,
          disabled: read === null,
          loading: runImport.isPending,
          onSubmit: (): void => (removes ? setConfirming(true) : commit()),
        }}
        title={WORD_IMPORT_TITLE}
      >
        <Stack gap="block">
          {error === null ? null : <DialogFailure>{error}</DialogFailure>}
          <FormatChoice format={format} onFormat={setFormat} />
          <IntoChoice
            choice={{ intoKind, name, effect, existingId, mode }}
            lists={lists}
            onChoice={(next): void => {
              setIntoKind(next.intoKind);
              setName(next.name);
              setEffect(next.effect);
              setExistingId(next.existingId);
              setMode(next.mode);
            }}
          />
          {read === null ? null : <ImportPreviewLines into={target?.name} read={read} removes={removes} />}
        </Stack>
      </FormDialog>
      <ConfirmDialog
        confirmLabel={WORD_IMPORT_REPLACE_SUBMIT_NAME}
        confirmTone="destructive"
        description={read === null || target === undefined ? undefined : `Removes ${phraseCount(read.removed)} from ${target.name}. This can't be undone.`}
        forceRender={true}
        onConfirm={commit}
        onOpenChange={setConfirming}
        open={confirming}
        title={`Replace the phrases in ${target?.name ?? "this list"}?`}
      />
    </>
  );
}

/** What the import will do, read before it writes: the phrases it adds, those a replace removes, and each skip. */
function ImportPreviewLines({
  read,
  removes,
  into,
}: {
  readonly read: ImportWordsPreview;
  readonly removes: boolean;
  readonly into: string | undefined;
}): ReactElement {
  const skips = skipLine(read.skipped, "Skips");
  return (
    <Stack data-slot="word-import-preview" gap="tight" role="status">
      <Text>{`Adds ${phraseCount(read.added)}.`}</Text>
      {removes ? <Text tone="warning">{`Removes ${phraseCount(read.removed)} from ${into ?? "the list"}.`}</Text> : null}
      {skips === null ? null : <Text voice="gloss">{skips}</Text>}
    </Stack>
  );
}

/** The guessed format as one line with "Change", which reveals every format. */
function FormatChoice({ format, onFormat }: { readonly format: WordImportFormat; readonly onFormat: (next: WordImportFormat) => void }): ReactElement {
  const [changingFormat, setChangingFormat] = useState(false);
  return (
    <Fieldset>
      <FieldsetLegend>{WORD_IMPORT_FORMAT_LEGEND}</FieldsetLegend>
      {changingFormat ? (
        <RadioGroup onValueChange={(next): void => onFormat(WORD_IMPORT_FORMATS.find((one) => one === next) ?? format)} value={format}>
          {WORD_IMPORT_FORMATS.map((one) => (
            <RadioGroupItem key={one} value={one}>
              {WORD_IMPORT_FORMAT_NAMES[one]}
            </RadioGroupItem>
          ))}
        </RadioGroup>
      ) : (
        <Row align="center" gap="field" wrap={true}>
          <Text>{WORD_IMPORT_FORMAT_NAMES[format]}</Text>
          <Button onClick={(): void => setChangingFormat(true)} size="sm" variant="ghost">
            {WORD_IMPORT_CHANGE_FORMAT_NAME}
          </Button>
        </Row>
      )}
    </Fieldset>
  );
}

interface IntoState {
  readonly intoKind: IntoKind;
  readonly name: string;
  readonly effect: number;
  readonly existingId: WordListId | undefined;
  readonly mode: WordImportMode;
}

/** Where the phrases go: a new list with its name and effect, or an existing list, added to or replaced. */
function IntoChoice({
  choice,
  lists,
  onChoice,
}: {
  readonly choice: IntoState;
  readonly lists: readonly WordListSummary[];
  readonly onChoice: (next: IntoState) => void;
}): ReactElement {
  return (
    <Fieldset>
      <FieldsetLegend>{WORD_IMPORT_INTO_LEGEND}</FieldsetLegend>
      <Stack gap="field">
        <RadioGroup
          onValueChange={(next): void => onChoice({ ...choice, intoKind: INTO_KINDS.find((one) => one === next) ?? choice.intoKind })}
          value={choice.intoKind}
        >
          <RadioGroupItem value="new">{WORD_IMPORT_NEW_LIST_NAME}</RadioGroupItem>
          {lists.length === 0 ? null : <RadioGroupItem value="existing">{WORD_IMPORT_EXISTING_LIST_NAME}</RadioGroupItem>}
        </RadioGroup>
        {choice.intoKind === "new" ? (
          <>
            <Field label={WORD_LIST_NAME_FIELD_NAME}>
              <Input maxLength={WORD_LIST_NAME_MAX} onChange={(event): void => onChoice({ ...choice, name: event.target.value })} value={choice.name} />
            </Field>
            <WordEffectControl onCommit={(effect): void => onChoice({ ...choice, effect })} value={choice.effect} />
          </>
        ) : (
          <>
            <Field label={WORD_IMPORT_TARGET_NAME}>
              <Select
                aria-label={WORD_IMPORT_TARGET_NAME}
                items={lists.map((list) => ({ label: list.name, value: list.id }))}
                onValueChange={(next): void => onChoice({ ...choice, existingId: lists.find((list) => list.id === next)?.id ?? choice.existingId })}
                value={choice.existingId}
              />
            </Field>
            {/* Its own fieldset and legend: inside the target's fieldset the group would otherwise take that legend's name too. */}
            <Fieldset>
              <FieldsetLegend>{WORD_IMPORT_HOW_NAME}</FieldsetLegend>
              <RadioGroup
                onValueChange={(next): void => onChoice({ ...choice, mode: WORD_IMPORT_MODES.find((one) => one === next) ?? choice.mode })}
                value={choice.mode}
              >
                {WORD_IMPORT_MODES.map((one) => (
                  <RadioGroupItem key={one} value={one}>
                    {MODE_NAMES[one]}
                  </RadioGroupItem>
                ))}
              </RadioGroup>
            </Fieldset>
          </>
        )}
      </Stack>
    </Fieldset>
  );
}

/** The result: what the import added and skipped, and the door to the list it filled. */
function ImportDone({ line, listId }: { readonly line: string; readonly listId: WordListId }): ReactElement {
  return (
    // Nothing is left to cancel once the import is done: the corner closes it, and the footer offers the list.
    <FormDialog
      closeButton={true}
      exit="corner"
      onOpenChange={(next): void => (next ? undefined : clearWordImportRequest())}
      open={true}
      submit={{
        label: "Open list",
        onSubmit: (): void => {
          clearWordImportRequest();
          selectCollectionMember(WORD_LISTS_GROUP_ID, listId);
        },
      }}
      title={WORD_IMPORT_TITLE}
    >
      <Text role="status">{line}</Text>
    </FormDialog>
  );
}
