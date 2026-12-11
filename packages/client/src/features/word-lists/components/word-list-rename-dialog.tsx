// Rename a list. A preset names its lists by name, so the dialog names the presets that use this one before it commits,
// and offers to rename it in them too in the same write; left unticked, it says those presets will stop using it. A taken
// name is the field's error, with the typed text kept.

import type { WordListView } from "@orb/contracts/word-lists";
import { WORD_LIST_NAME_MAX } from "@orb/contracts/word-lists";
import { Checkbox } from "@orb/ui/checkbox";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useState } from "react";
import { FormDialog } from "#components";
import { useInvalidation, useRenameWordList, useTRPC } from "#data";
import { PRESET_USES_JOIN, presetUseText, WORD_LIST_NAME_FIELD_NAME, WORD_LIST_RENAME_NAME, WORD_RENAME_PRESETS_NAME, WORD_RENAME_TITLE } from "#lib";

export function WordListRenameDialog({
  list,
  open,
  onOpenChange,
}: {
  readonly list: WordListView;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const rename = useRenameWordList({ trpc, invalidation });
  const presets = useQuery({ ...trpc.wordLists.usage.queryOptions({ id: list.id }), enabled: open }).data?.presets ?? [];
  const [name, setName] = useState(list.name);
  const [renamePresets, setRenamePresets] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const close = (): void => {
    setName(list.name);
    setRenamePresets(true);
    setError(null);
    onOpenChange(false);
  };
  return (
    <FormDialog
      closeButton={true}
      onOpenChange={(next): void => (next ? onOpenChange(true) : close())}
      open={open}
      submit={{
        label: WORD_LIST_RENAME_NAME,
        disabled: trimmed === "" || trimmed === list.name,
        loading: rename.isPending,
        onSubmit: (): void => {
          rename.mutate(
            { id: list.id, name: trimmed, renamePresets },
            {
              onSuccess: close,
              onError: (failure): void => setError(failure.message),
            },
          );
        },
      }}
      title={WORD_RENAME_TITLE}
    >
      <Stack gap="field">
        <Field error={error ?? undefined} label={WORD_LIST_NAME_FIELD_NAME}>
          <Input
            maxLength={WORD_LIST_NAME_MAX}
            onChange={(event): void => {
              setName(event.target.value);
              setError(null);
            }}
            value={name}
          />
        </Field>
        {presets.length === 0 ? null : (
          <Stack gap="tight">
            {/* The Field's label is a real <label> for the box, so its text is the box's target as well as its name. */}
            <Field label={WORD_RENAME_PRESETS_NAME} orientation="horizontal">
              <Checkbox checked={renamePresets} onCheckedChange={(next): void => setRenamePresets(next)} />
            </Field>
            <Text voice="gloss">{presets.map(presetUseText).join(PRESET_USES_JOIN)}</Text>
            {renamePresets ? null : (
              <Text tone="warning">{`${String(presets.length)} preset${presets.length === 1 ? "" : "s"} will stop using this list.`}</Text>
            )}
          </Stack>
        )}
      </Stack>
    </FormDialog>
  );
}
