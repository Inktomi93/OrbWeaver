// @subject packages/client/src/lib/model-list-copy.ts
// A catalog refresh that answered in part says why the missing lists are missing, the way a failed one says why it failed.
import { catalogRefreshSentence } from "@orb/client/lib";
import type { CatalogRefreshOutcome } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const REASON = "OpenRouter's embeddings list answered 502";

test("a refresh that answered in part names the reason the missing lists are missing, and names no reason a whole one does not have", () => {
  const partial: CatalogRefreshOutcome = { state: "partial", models: 1, missingKinds: ["embedding", "rerank"], reason: REASON };
  expect(catalogRefreshSentence(partial)).toContain(REASON);

  // Controls: a failed refresh states its reason, and a complete one has none to state.
  expect(catalogRefreshSentence({ state: "failed", reason: REASON })).toContain(REASON);
  expect(catalogRefreshSentence({ state: "complete", models: 3 })).not.toContain(REASON);
});
