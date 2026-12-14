// Typed word-lists errors. A list that is missing and one that is another owner's are one answer: every read is
// owner-scoped in its WHERE, so neither error is a foreign-existence oracle.
import { DomainConflictError, DomainNotFoundError, DomainOperationError } from "@orb/kit/errors";
import type { WordListId } from "@orb/kit/ids";

export class WordListNotFoundError extends DomainNotFoundError {
  constructor(id: WordListId) {
    super({ kind: "word_list", id });
    this.name = this.constructor.name;
  }
}

/** A preset attaches a list by its name, so one owner holds one list per name. */
export class WordListNameConflictError extends DomainConflictError {
  constructor(name: string) {
    super(`a word list named "${name}" already exists`);
    this.name = this.constructor.name;
  }
}

/** Why a word-list write was refused: the list would pass its cap, phrases moved to their own list, or an unreadable file. */
export const WORD_LIST_REFUSAL_CODE = {
  importUnreadable: "word_import_unreadable",
  moveToSelf: "word_list_move_to_self",
  tooLarge: "word_list_too_large",
} as const;

/** A write that would leave a list past `WORD_LIST_ENTRIES_MAX` phrases. */
export class WordListTooLargeError extends DomainOperationError {
  constructor(name: string, count: number, max: number) {
    super(WORD_LIST_REFUSAL_CODE.tooLarge, `the word list "${name}" would hold ${String(count)} phrases; a list holds at most ${String(max)}`);
    this.name = this.constructor.name;
  }
}

/** A move names one list as both its source and its target. */
export class WordListMoveToSelfError extends DomainOperationError {
  constructor() {
    super(WORD_LIST_REFUSAL_CODE.moveToSelf, "phrases cannot be moved to the list they are already in");
    this.name = this.constructor.name;
  }
}

/** An import whose text is not in the format it names. */
export class WordImportUnreadableError extends DomainOperationError {
  constructor(format: string, reason: string) {
    super(WORD_LIST_REFUSAL_CODE.importUnreadable, `the text is not a ${format} word list: ${reason}`);
    this.name = this.constructor.name;
  }
}
