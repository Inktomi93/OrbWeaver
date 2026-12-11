// The Word lists collection contribution: the `collection` body of the `wordLists` config group. A list is a member;
// its phrases, their search and their bulk edit live in the member surface, so the band declares no bulk mode of its
// own (a band toggle would change nothing on the landing, which lists lists, not phrases).

import { WORD_LIST_NAME_MAX } from "@orb/contracts/word-lists";
import type { CollectionContribution } from "#lib";
import { WORD_LIST_IMPORT_NAME, WORD_LIST_NAME_FIELD_NAME, WORD_LIST_NEW_NAME, WORD_LISTS_EMPTY_TEXT } from "#lib";
import { WordImportDialog } from "../components/word-import-dialog.tsx";
import { WordListAboutBody, WordListContextBody } from "../components/word-list-context-body.tsx";
import { WordListRows } from "../components/word-list-rows.tsx";
import {
  useCreateWordListMember,
  useImportWordListFile,
  useWordListMemberTitle,
  useWordListsCount,
  useWordListsInsights,
} from "../hooks/use-word-list-collection.ts";
import { WordListMemberSurface } from "../surfaces/word-list-member-surface.tsx";

/** The file types the one import path reads. */
const WORD_IMPORT_ACCEPT = ".txt,.json,text/plain,application/json";

export const wordListsCollection: CollectionContribution = {
  emptyText: WORD_LISTS_EMPTY_TEXT,
  useCount: useWordListsCount,
  insights: { useInsights: useWordListsInsights },
  useMemberTitle: useWordListMemberTitle,
  create: {
    label: WORD_LIST_NEW_NAME,
    useRun: useCreateWordListMember,
    askName: { fieldLabel: WORD_LIST_NAME_FIELD_NAME, maxLength: WORD_LIST_NAME_MAX },
  },
  importFile: { label: WORD_LIST_IMPORT_NAME, accept: WORD_IMPORT_ACCEPT, useRun: useImportWordListFile, dialog: () => <WordImportDialog /> },
  list: (view) => <WordListRows view={view} />,
  detail: (view) => <WordListMemberSurface view={view} />,
  // Applies answers what happens to this list: which presets use it, then what the Chat connection does with it. About says what the list is.
  context: {
    kind: "body",
    title: "Where it’s used",
    render: (view) => <WordListContextBody memberId={view.memberId} />,
    about: (view) => <WordListAboutBody memberId={view.memberId} />,
  },
};
