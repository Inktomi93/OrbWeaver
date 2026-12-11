import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import type { Trpc } from "#data";
import { CORPUS_SEARCH_DISCLOSURE_NAME } from "../lib/corpus-control-names.ts";

// A keyword answer carries its own coverage and states its cause; only a semantic answer has these limits to disclose.
type Search = Exclude<inferOutput<Trpc["search"]["search"]>, { readonly retrieval: "keyword" }>;
const TARGET_DISCLOSURE: Readonly<Record<Search["over"], string>> = {
  characters: "Results ranked by meaning, not exact words.",
  discover: "Nearest indexed chat passages. Character groups use saved memory credit; other passages open their transcript. This is a top-results preview.",
  digests: "Nearest saved memory digests. These are generated summaries, not verbatim dialogue.",
  images: "Caption and image-likeness matches from indexed assets.",
  entities: "Nearest indexed entities.",
  corpus: "Nearest indexed passages and memory summaries.",
  documents: "Nearest indexed document chunks.",
};

export function CorpusSearchDisclosure({ result }: { readonly result: Search }): ReactElement {
  return (
    <Stack gap="tight">
      <Text voice="gloss">{TARGET_DISCLOSURE[result.over]}</Text>
      <Collapsible>
        <CollapsibleTrigger>{CORPUS_SEARCH_DISCLOSURE_NAME}</CollapsibleTrigger>
        <CollapsiblePanel offset="row">
          <Text voice="gloss">
            Request limit: {result.coverage.requestLimit}. Candidate limit: {result.coverage.candidateLimit}.
            {result.coverage.evidencePerCharacter === null ? "" : ` Evidence per character: ${result.coverage.evidencePerCharacter}.`} Rerank:{" "}
            {result.coverage.reranked ? "requested" : "off"}.
          </Text>
        </CollapsiblePanel>
      </Collapsible>
    </Stack>
  );
}
