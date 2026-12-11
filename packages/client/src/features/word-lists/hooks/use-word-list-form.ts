// A list's autosave form (D66): its effect, the one authored field the member surface edits in place. The name changes
// through the rename verb, which also renames the list in the presets that name it, and the phrases through their own
// verbs, so a keystroke in either never rides an effect save.

import { WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import { createAutosaveEntityForm } from "#forms/editor";

export interface WordListFormValues {
  readonly effect: number;
}

export const WordListForm = createAutosaveEntityForm<WordListFormValues>({ defaultValues: { effect: WORD_EFFECT_DEFAULT } });
