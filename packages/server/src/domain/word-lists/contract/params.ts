// Every word-lists verb's params. The wire inputs live in `@orb/contracts/word-lists`; each verb takes its parsed
// input beside the acting principal, never a re-spelled copy.

import type { Principal } from "@orb/contracts/identity";
import type { ImportWordsInput, WordImportMode, WordListSource } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";

interface WordListsActorParams {
  readonly principal: Principal;
}

export type ListWordListsParams = WordListsActorParams;

export type CountWordListsParams = WordListsActorParams;

export interface GetWordListParams extends WordListsActorParams {
  readonly id: WordListId;
}

export interface CreateWordListParams extends WordListsActorParams {
  readonly name: string;
  readonly description?: string | null | undefined;
  readonly effect: number;
  readonly entries: readonly string[];
  /** Set only by the seed of a shipped list; the wire's create input has no source. */
  readonly source?: WordListSource | undefined;
}

export interface UpdateWordListParams extends WordListsActorParams {
  readonly id: WordListId;
  /** `null` clears the description; absent leaves it. */
  readonly description?: string | null | undefined;
  readonly effect?: number | undefined;
  readonly add?: readonly string[] | undefined;
}

export interface RenameWordListParams extends WordListsActorParams {
  readonly id: WordListId;
  readonly name: string;
  /** Rename the list in every preset naming it too, in the same write. */
  readonly renamePresets: boolean;
}

export interface RemoveWordListParams extends WordListsActorParams {
  readonly id: WordListId;
}

export interface WordListUsageParams extends WordListsActorParams {
  readonly id: WordListId;
}

export interface ExportWordListParams extends WordListsActorParams {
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
