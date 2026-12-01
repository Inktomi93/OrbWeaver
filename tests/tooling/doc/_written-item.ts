// The one place a doc test gets real What, Why and Done when text, because a mint refuses an item without it.
import type { ChallengeRank, ItemContent, NewItemInput } from "../../../tooling/src/doc/index.ts";
import { itemTemplate } from "../../../tooling/src/doc/index.ts";

export const WRITTEN_CONTENT = {
  what: "Split the ledger into one file per decision.",
  why: "One file holds every ruling, so no two lanes can edit it at once.",
  done: "Each ruling has its own file and the index lists them.",
} satisfies ItemContent;

/** A mint refuses an item with no axes, so a test that does not care which rank it gets takes this one. */
const DEFAULT_RANK = "C" satisfies ChallengeRank;
/** One tuple per band, so a minted fixture carries axes that justify its rank and `drift` stays quiet. A
 *  CLI test that names `--challenge` passes `--scores scoresForRank(rank)` beside it. */
export function scoresForRank(rank: ChallengeRank): string {
  switch (rank) {
    case "D":
      return "0,0,0,0,0";
    case "C":
      return "1,0,1,1,0";
    case "B":
      return "2,1,1,1,1";
    case "A":
      return "2,2,2,2,1";
    case "S":
      return "3,3,2,2,2";
    case "SS":
    case "SSS":
      return "1,0,1,1,0";
  }
}

/** `input` as a mint takes it: the written default fills each section, and a rank it did not set arrives with axes
 *  that earn it (SS and SSS arrive as overrides above a C band). */
export function written(
  input: Omit<NewItemInput, "content" | "challenge" | "scores" | "override"> & {
    readonly challenge?: NewItemInput["challenge"];
    readonly scores?: NewItemInput["scores"];
    readonly override?: NewItemInput["override"];
    readonly content?: Partial<ItemContent>;
  },
): NewItemInput {
  const challenge = input.challenge === undefined ? DEFAULT_RANK : input.challenge;
  let scores = input.scores;
  if (scores === undefined) {
    scores = challenge === null ? null : scoresForRank(challenge);
  }
  let override = input.override;
  if (override === undefined) {
    override = challenge === "SS" || challenge === "SSS" ? challenge : null;
  }
  return { ...input, challenge, scores, override, content: { ...WRITTEN_CONTENT, ...input.content } };
}

const BARE_ITEM = { kind: "work", status: "open", updated: "2026-09-23", challenge: DEFAULT_RANK, scores: scoresForRank(DEFAULT_RANK) } as const;

/** An item file as the template leaves it: every section at its prompt, ranked so only the prompts refuse it. */
export function bareItemSource(title: string): string {
  return itemTemplate(BARE_ITEM, title);
}

/** The prompt the template puts under `## <section>`, read from the template itself. */
export function templatePrompt(section: "What" | "Why" | "Done when" | "Evidence"): string {
  const prompt = new RegExp(`^## ${section}\\n\\n(.+)$`, "mu").exec(bareItemSource("T"))?.[1];
  if (prompt === undefined) {
    throw new Error(`the item template has no ## ${section} prompt`);
  }
  return prompt;
}
