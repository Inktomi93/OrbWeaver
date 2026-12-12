// A list's autosave form (D66): its description and effect, the authored fields the member surface edits in place. An
// empty description saves as none. The name changes
// through the rename verb, which also renames the list in the presets that name it, and the phrases through their own
// verbs, so a keystroke in either never rides an effect save.

import { WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import { createAutosaveEntityForm } from "#forms/editor";

export interface WordListFormValues {
  readonly description: string;
  readonly effect: number;
}

export const WordListForm = createAutosaveEntityForm<WordListFormValues>({ defaultValues: { description: "", effect: WORD_EFFECT_DEFAULT } });
