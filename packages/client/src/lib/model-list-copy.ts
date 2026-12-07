// The words a model list's gaps and a catalog refresh's outcome are said in: the add dialog's picker, the Admin
// refresh button and the Jobs list read them, so one refresh reads the same in every place it is shown.

import type { CatalogRefreshOutcome, ModelKind } from "@orb/contracts/inference";

// Each kind of model as a list of them is named.
const MODEL_KIND_LIST_WORDS: Record<ModelKind, string> = {
  generation: "chat",
  embedding: "embedding",
  rerank: "rerank",
};

// The kinds as one phrase: "embedding", "embedding and rerank".
function modelKindsPhrase(kinds: readonly ModelKind[]): string {
  const words = kinds.map((kind) => MODEL_KIND_LIST_WORDS[kind]);
  const last = words.at(-1);
  return words.length <= 1 ? (last ?? "") : `${words.slice(0, -1).join(", ")} and ${last}`;
}

/** The picker's notice for a list that answered without some kinds of its models. */
export function missingKindsNotice(listOwner: string, kinds: readonly ModelKind[]): string {
  return `${listOwner} did not send its ${modelKindsPhrase(kinds)} models this time, so they are missing from this list. Try again later to see them.`;
}

/** A forced catalog refresh's outcome as one sentence. */
export function catalogRefreshSentence(outcome: CatalogRefreshOutcome): string {
  switch (outcome.state) {
    case "complete":
      return `Refreshed: ${String(outcome.models)} models listed.`;
    case "partial":
      return `Refreshed in part: ${String(outcome.models)} models listed, and the ${modelKindsPhrase(outcome.missingKinds)} models are missing: ${outcome.reason}. The earlier catalog stays in use.`;
    case "failed":
      return `The refresh failed: ${outcome.reason}. The earlier catalog stays in use.`;
    case "cleared":
      return "Cleared: each connection reads its list again on its next use.";
  }
}
