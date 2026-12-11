// Every word-lists verb's params. The wire inputs live in `@orb/contracts/word-lists`; each verb takes its parsed
// input beside the acting principal, never a re-spelled copy.

import type { Principal } from "@orb/contracts/identity";
import type { ImportWordsInput, WordImportMode } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";

interface WordListsActorParams {
  readonly principal: Principal;
}

export type ListWordListsParams = WordListsActorParams;

export interface GetWordListParams extends WordListsActorParams {
  readonly id: WordListId;
}

export interface CreateWordListParams extends WordListsActorParams {
  readonly name: string;
  readonly effect: number;
  readonly entries: readonly string[];
}

export interface UpdateWordListParams extends WordListsActorParams {
  readonly id: WordListId;
  readonly name?: string | undefined;
  readonly effect?: number | undefined;
  readonly add?: readonly string[] | undefined;
}

export interface RemoveWordListParams extends WordListsActorParams {
  readonly id: WordListId;
}

export interface RemoveWordsParams extends WordListsActorParams {
  readonly id: WordListId;
  readonly phrases: readonly string[];
}

export interface MoveWordsParams extends WordListsActorParams {
  readonly from: WordListId;
  readonly to: WordListId;
  readonly phrases: readonly string[];
}

export interface ImportWordsParams extends WordListsActorParams {
  readonly input: ImportWordsInput;
}

/** How one import lands on a list that already holds phrases. */
export interface ImportTarget {
  readonly mode: WordImportMode;
  readonly existing: readonly string[];
}
