// The typed API surface of the Word lists library (D358): the DI bundle every verb closes over and the verb interface.
// Every verb is ownership-scoped off `principal.userId`; ownership is the gate, so no guard is injected. The chat turn
// never reads these rows itself: inference reads a preset's attached lists through the `ReadWordListsOp` port, which
// the composition root binds to `readByNames`.

import type { ImportWordsResult, WordListSummary, WordListView } from "@orb/contracts/word-lists";
import type { Db } from "@orb/db";
import type { DbAssemblyInput } from "@orb/db/wiring";
import type { InferenceDeps } from "@orb/inference";
import type { WordListId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AuditWiring } from "#foundation/observability";
import type {
  CreateWordListParams,
  GetWordListParams,
  ImportWordsParams,
  ListWordListsParams,
  MoveWordsParams,
  RemoveWordListParams,
  RemoveWordsParams,
  UpdateWordListParams,
} from "./params.ts";

/** The audit entity every Word lists verb writes under. */
export const WORD_LIST_AUDIT_ENTITY = "word_list";

export interface WordListsContext {
  readonly db: Db;
  readonly now: Clock;
  readonly newWordListId: () => WordListId;
  readonly audit: AuditWiring["log"];
}

export type WordListsAssemblyContext = DbAssemblyInput<WordListsContext>;

export interface WordListsService {
  /** The caller's lists, name-sorted, without their entries. */
  readonly list: (params: ListWordListsParams) => Promise<WordListSummary[]>;
  /** One owned list with its entries. */
  readonly get: (params: GetWordListParams) => Promise<WordListView>;
  /** Mint a list. Its entries are trimmed and kept once each; a name the owner already uses is a typed conflict. */
  readonly create: (params: CreateWordListParams) => Promise<WordListView>;
  /** Rename a list, change its effect, or add phrases after its own. */
  readonly update: (params: UpdateWordListParams) => Promise<WordListView>;
  /** Delete a list. A preset that names it keeps the name, and its turns say the list is not in the library. */
  readonly remove: (params: RemoveWordListParams) => Promise<void>;
  /** Bulk edit: remove the named phrases. */
  readonly removeWords: (params: RemoveWordsParams) => Promise<WordListView>;
  /** Bulk edit: move the named phrases to another list, both lists written in one batch. */
  readonly moveWords: (params: MoveWordsParams) => Promise<{ readonly from: WordListView; readonly to: WordListView }>;
  /** The one import path: one format read into a new list or an existing one. */
  readonly importWords: (params: ImportWordsParams) => Promise<ImportWordsResult>;
  /** The owner's lists with these names, for the inference port. A name the owner has no list under is absent. */
  readonly readByNames: InferenceDeps["readWordLists"];
}
