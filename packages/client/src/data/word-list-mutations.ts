// The Word lists library's writes. Every library verb raises `wordListsChanged` (and a rename that rewrites presets raises
// `presetsChanged` too), so each write is bus-driven: the event refreshes this device and the owner's others alike.

import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import { createEntityMutation } from "./create-entity-mutation.ts";
import type { Trpc } from "./trpc.ts";

type WordLists = Trpc["wordLists"];

export const useCreateWordList = createEntityMutation<inferInput<WordLists["create"]>, inferOutput<WordLists["create"]>>({
  options: (trpc) => trpc.wordLists.create.mutationOptions(),
  busDriven: true,
  errorToast: "Couldn't create that word list.",
});

export const useUpdateWordList = createEntityMutation<inferInput<WordLists["update"]>, inferOutput<WordLists["update"]>>({
  options: (trpc) => trpc.wordLists.update.mutationOptions(),
  busDriven: true,
  errorToast: "Couldn't save that word list.",
});

export const useRenameWordList = createEntityMutation<inferInput<WordLists["rename"]>, inferOutput<WordLists["rename"]>>({
  options: (trpc) => trpc.wordLists.rename.mutationOptions(),
  busDriven: true,
  failureShownInline: "the rename dialog's name field",
});

export const useRemoveWordList = createEntityMutation<inferInput<WordLists["remove"]>, inferOutput<WordLists["remove"]>>({
  options: (trpc) => trpc.wordLists.remove.mutationOptions(),
  busDriven: true,
  errorToast: "Couldn't delete that word list.",
});

export const useRemoveWords = createEntityMutation<inferInput<WordLists["removeWords"]>, inferOutput<WordLists["removeWords"]>>({
  options: (trpc) => trpc.wordLists.removeWords.mutationOptions(),
  busDriven: true,
  errorToast: "Couldn't remove those phrases.",
});

export const useMoveWords = createEntityMutation<inferInput<WordLists["moveWords"]>, inferOutput<WordLists["moveWords"]>>({
  options: (trpc) => trpc.wordLists.moveWords.mutationOptions(),
  busDriven: true,
  errorToast: "Couldn't move those phrases.",
});

export const useImportWords = createEntityMutation<inferInput<WordLists["importWords"]>, inferOutput<WordLists["importWords"]>>({
  options: (trpc) => trpc.wordLists.importWords.mutationOptions(),
  busDriven: true,
  failureShownInline: "the import dialog's source step",
});
