// The name of a new word list that phrases move into, asked before it is made. The dialog stays open until the list
// exists, so a taken name is the field's error with the typed text kept, as the rename dialog does.

import { WORD_LIST_NAME_MAX } from "@orb/contracts/word-lists";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import type { ReactElement } from "react";
import { useState } from "react";
import { WORD_LIST_NAME_FIELD_NAME, WORD_NEW_LIST_SUBMIT_NAME, WORD_NEW_LIST_TITLE } from "#lib";
import { FormDialog } from "./form-dialog.tsx";

/** How the create settled: `close` once the list exists, `fail` with the server's refusal to keep the dialog open. */
export interface NewListOutcome {
  readonly close: () => void;
  readonly fail: (message: string) => void;
}

/** Asks a new list's name for phrases moving into it; `description` says what moves and at which effect. */
export function NewListDialog({
  open,
  onOpenChange,
  description,
  pending,
  onCreate,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly description: string;
  readonly pending: boolean;
  readonly onCreate: (name: string, outcome: NewListOutcome) => void;
}): ReactElement {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const close = (): void => {
    setName("");
    setError(null);
    onOpenChange(false);
  };
  return (
    <FormDialog
      closeButton={true}
      description={description}
      onOpenChange={(next): void => (next ? onOpenChange(true) : close())}
      open={open}
      submit={{
        label: WORD_NEW_LIST_SUBMIT_NAME,
        disabled: trimmed === "",
        loading: pending,
        onSubmit: (): void => onCreate(trimmed, { close, fail: setError }),
      }}
      title={WORD_NEW_LIST_TITLE}
    >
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
    </FormDialog>
  );
}
