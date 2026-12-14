// domain/word-lists — front door: the only legal external import. The wire shapes live in `@orb/contracts/word-lists`.

export type { WordListSeedStepDeps } from "./contract/seed.ts";
export type { WordListsAssemblyContext, WordListsService } from "./contract/service.ts";
export { createWordListsService } from "./service.ts";
export {
  createWordListInputSchema,
  moveWordsInputSchema,
  removeWordsInputSchema,
  renameWordListInputSchema,
  updateWordListInputSchema,
  wordListIdInputSchema,
  wordStatusInputSchema,
} from "./substrate/index.ts";
export { createWordListSeedStep } from "./verbs/seed.ts";
