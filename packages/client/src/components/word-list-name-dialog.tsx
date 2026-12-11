// The name of a new word list that phrases move into, asked before it is made.

import { WORD_LIST_NAME_MAX } from "@orb/contracts/word-lists";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import type { ReactElement } from "react";
import { useState } from "react";
import { WORD_LIST_NAME_FIELD_NAME, WORD_NEW_LIST_SUBMIT_NAME, WORD_NEW_LIST_TITLE } from "#lib";
import { FormDialog } from "./form-dialog.tsx";

/** Asks a new list's name for phrases moving into it; `description` says what moves and at which effect. */
export function NewListDialog({
  open,
  onOpenChange,
  description,
  onCreate,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly description: string;
  readonly onCreate: (name: string) => void;
}): ReactElement {
  const [name, setName] = useState("");
  const trimmed = name.trim();
  return (
    <FormDialog
      closeButton={true}
      description={description}
      onOpenChange={(next): void => {
        if (!next) {
          setName("");
        }
        onOpenChange(next);
      }}
      open={open}
      submit={{
        label: WORD_NEW_LIST_SUBMIT_NAME,
        disabled: trimmed === "",
        onSubmit: (): void => {
          onCreate(trimmed);
          onOpenChange(false);
        },
      }}
      title={WORD_NEW_LIST_TITLE}
    >
      <Field label={WORD_LIST_NAME_FIELD_NAME}>
        <Input maxLength={WORD_LIST_NAME_MAX} onChange={(event): void => setName(event.target.value)} value={name} />
      </Field>
    </FormDialog>
  );
}
