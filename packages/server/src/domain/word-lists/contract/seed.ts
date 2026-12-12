// The seed of one shipped Word list (D263): the composition root reads the list from the default content and this
// domain creates it under the receiving user's own Principal. The domain never reads the shipped files itself.

import type { Principal } from "@orb/contracts/identity";
import type { WordListSource } from "@orb/contracts/word-lists";
import type { WordListsService } from "./service.ts";

/** One shipped list, as the create verb takes it. */
export interface SeedWordListInput {
  readonly name: string;
  readonly description: string;
  readonly effect: number;
  readonly entries: readonly string[];
  readonly source: WordListSource;
}

export interface WordListSeedStepDeps {
  /** The shipped list, or `null` when this install ships no source for it. */
  readonly read: () => Promise<SeedWordListInput | null>;
  readonly create: WordListsService["create"];
}

/** One manifest item's seed: `true` once it settled, `false` to leave it unrecorded for the next seed. */
export type WordListSeedStep = (principal: Principal) => Promise<boolean>;
