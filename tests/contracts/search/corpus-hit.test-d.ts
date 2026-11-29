// @subject packages/contracts/src/search/index.ts
// A corpus hit names its source and text; the stored digest identities the dedupe works from never leave the server.
import type { CorpusHit } from "@orb/contracts/search";
import { expectTypeOf, test } from "vitest";

test("a corpus hit carries its source, title, scores and text, and no block identities", () => {
  expectTypeOf<keyof CorpusHit>().toEqualTypeOf<"source" | "chatTitle" | "relevance" | "score" | "text">();
});
