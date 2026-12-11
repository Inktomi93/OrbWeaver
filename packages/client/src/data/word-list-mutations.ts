// The Word lists library's writes. The library raises no bus event, so each write invalidates the reads it changes: every
// list read, and the presets a rename rewrites.

import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import { createEntityMutation } from "./create-entity-mutation.ts";
import type { Trpc } from "./trpc.ts";

type WordLists = Trpc["wordLists"];

export const useCreateWordList = createEntityMutation<inferInput<WordLists["create"]>, inferOutput<WordLists["create"]>>({
  options: (trpc) => trpc.wordLists.create.mutationOptions(),
  invalidates: (trpc) => [trpc.wordLists.pathFilter()],
  errorToast: "Couldn't create that word list.",
});

export const useUpdateWordList = createEntityMutation<inferInput<WordLists["update"]>, inferOutput<WordLists["update"]>>({
  options: (trpc) => trpc.wordLists.update.mutationOptions(),
  invalidates: (trpc) => [trpc.wordLists.pathFilter()],
  errorToast: "Couldn't save that word list.",
});

export const useRenameWordList = createEntityMutation<inferInput<WordLists["rename"]>, inferOutput<WordLists["rename"]>>({
  options: (trpc) => trpc.wordLists.rename.mutationOptions(),
  invalidates: (trpc) => [trpc.wordLists.pathFilter(), trpc.preset.pathFilter()],
  failureShownInline: "the rename dialog's name field",
});

export const useRemoveWordList = createEntityMutation<inferInput<WordLists["remove"]>, inferOutput<WordLists["remove"]>>({
  options: (trpc) => trpc.wordLists.remove.mutationOptions(),
  invalidates: (trpc) => [trpc.wordLists.pathFilter()],
  errorToast: "Couldn't delete that word list.",
});

export const useRemoveWords = createEntityMutation<inferInput<WordLists["removeWords"]>, inferOutput<WordLists["removeWords"]>>({
  options: (trpc) => trpc.wordLists.removeWords.mutationOptions(),
  invalidates: (trpc) => [trpc.wordLists.pathFilter()],
  errorToast: "Couldn't remove those phrases.",
});

export const useMoveWords = createEntityMutation<inferInput<WordLists["moveWords"]>, inferOutput<WordLists["moveWords"]>>({
  options: (trpc) => trpc.wordLists.moveWords.mutationOptions(),
  invalidates: (trpc) => [trpc.wordLists.pathFilter()],
  errorToast: "Couldn't move those phrases.",
});

export const useImportWords = createEntityMutation<inferInput<WordLists["importWords"]>, inferOutput<WordLists["importWords"]>>({
  options: (trpc) => trpc.wordLists.importWords.mutationOptions(),
  invalidates: (trpc) => [trpc.wordLists.pathFilter()],
  failureShownInline: "the import dialog's source step",
});
