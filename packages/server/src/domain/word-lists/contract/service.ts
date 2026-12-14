// The typed API surface of the Word lists library (D358): the DI bundle every verb closes over and the verb interface.
// Every verb is ownership-scoped off `principal.userId`; ownership is the gate, so no guard is injected. The chat turn
// never reads these rows itself: inference reads a preset's attached lists through the `ReadWordListsOp` port, which
// the composition root binds to `readByNames`. The presets that name a list are preset's rows, read and renamed through
// two injected ops.

import type { PortableFile, PortableImportOutcome } from "@orb/contracts/portability";
import type { ImportWordsPreview, ImportWordsResult, WordListSummary, WordListUsage, WordListView } from "@orb/contracts/word-lists";
import type { Db } from "@orb/db";
import type { DbAssemblyInput, StatementToken } from "@orb/db/wiring";
import type { InferenceDeps } from "@orb/inference";
import type { UserId, WordListId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AuditWiring } from "#foundation/observability";
import type { EmitUserEvent } from "#src/ports/character.needs.ts";
import type { PresetsNamingWordListOp } from "#src/ports/word-lists.needs.ts";
import type {
  CountWordListsParams,
  CreateWordListParams,
  ExportWordListParams,
  GetWordListParams,
  ImportWordsParams,
  ListWordListsParams,
  MoveWordsParams,
  RemoveWordListParams,
  RemoveWordsParams,
  RenameWordListParams,
  UpdateWordListParams,
  WordListUsageParams,
} from "./params.ts";

/** The audit entity every Word lists verb writes under. */
export const WORD_LIST_AUDIT_ENTITY = "word_list";

/** Preset's statements that rename a list in every owned preset naming it, stamped `at`; the rename batches them with
 *  its own write. */
export type RenameWordListInPresetsOp = (ownerId: UserId, from: string, to: string, at: number) => Promise<readonly StatementToken[]>;

export interface WordListsContext {
  readonly db: Db;
  readonly now: Clock;
  readonly newWordListId: () => WordListId;
  readonly audit: AuditWiring["log"];
  readonly presetsNamingList: PresetsNamingWordListOp;
  readonly renameInPresets: RenameWordListInPresetsOp;
  /** Every write announces `wordListsChanged` to the owner's devices; a rename that carries presets also `presetsChanged`. */
  readonly emitUserEvent: EmitUserEvent;
}

export type WordListsAssemblyContext = DbAssemblyInput<WordListsContext>;

/** One list as a download: its file name and the orb-native file text. */
export interface WordListFileText {
  readonly filename: string;
  readonly fileText: string;
}

export interface WordListsService {
  /** The caller's lists, name-sorted, without their entries. */
  readonly list: (params: ListWordListsParams) => Promise<WordListSummary[]>;
  /** How many lists the caller holds, read without the rows (the Settings census). */
  readonly count: (params: CountWordListsParams) => Promise<number>;
  /** One owned list with its entries. */
  readonly get: (params: GetWordListParams) => Promise<WordListView>;
  /** The owner's presets that name one list. */
  readonly usage: (params: WordListUsageParams) => Promise<WordListUsage>;
  /** Mint a list. Its entries are trimmed and kept once each; a name the owner already uses is a typed conflict. */
  readonly create: (params: CreateWordListParams) => Promise<WordListView>;
  /** Change a list's description or effect, or add phrases after its own. A blank description is stored as none. */
  readonly update: (params: UpdateWordListParams) => Promise<WordListView>;
  /** Rename a list, and with `renamePresets` the presets naming it in the same write. Without it they keep the old name,
   *  and their turns say the list is not in the library. */
  readonly rename: (params: RenameWordListParams) => Promise<WordListView>;
  /** Delete a list. A preset that names it keeps the name, and its turns say the list is not in the library. */
  readonly remove: (params: RemoveWordListParams) => Promise<void>;
  /** Bulk edit: remove the named phrases. */
  readonly removeWords: (params: RemoveWordsParams) => Promise<WordListView>;
  /** Bulk edit: move the named phrases to another list, both lists written in one batch. */
  readonly moveWords: (params: MoveWordsParams) => Promise<{ readonly from: WordListView; readonly to: WordListView }>;
  /** The one import path: one format read into a new list or an existing one. */
  readonly importWords: (params: ImportWordsParams) => Promise<ImportWordsResult>;
  /** What {@link WordListsService.importWords} would do with the same input, without writing. */
  readonly previewImport: (params: ImportWordsParams) => Promise<ImportWordsPreview>;
  /** One owned list as its portable file. */
  readonly exportList: (params: ExportWordListParams) => Promise<WordListFileText>;
  /** The backup bundle's half: every owned list as its portable file. */
  readonly exportFiles: (ownerId: UserId) => Promise<readonly PortableFile[]>;
  /** The backup bundle's half: one portable file into the owner's library. Equal content reuses the list; another list
   *  under the same name keeps its own, and the file lands beside it under a free name. */
  readonly importFile: (ownerId: UserId, file: PortableFile) => Promise<PortableImportOutcome>;
  /** The owner's lists with these names, for the inference port. A name the owner has no list under is absent. */
  readonly readByNames: InferenceDeps["readWordLists"];
}
