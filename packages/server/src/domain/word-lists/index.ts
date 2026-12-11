// domain/word-lists — front door: the only legal external import. The wire shapes live in `@orb/contracts/word-lists`.

export type { WordListsAssemblyContext, WordListsService } from "./contract/service.ts";
export { createWordListsService } from "./service.ts";
