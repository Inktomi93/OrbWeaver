// domain/search — COMPOSITION ROOT. Wires the W2 core verbs over the injected `SearchContext` (db +
// the required `roleClients` bundle). ZERO logic: it only calls the verb factories and assembles the
// `SearchService`. `findCharacters` is `knn` + display enrichment, so it receives the SAME `knn` instance
// wired here (the retrieval ranking has one home; `find-characters` never re-implements or sideways-imports
// it). The memory/discover/image/lexical verbs join here as they land (see `contract/service.ts` ledger).

import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { SearchContext, SearchService } from "./contract/service.ts";
import { forPersonSearch } from "./substrate/model-readiness.ts";
import { createCorpus } from "./verbs/corpus.ts";
import { createDigestSourceCoverage } from "./verbs/digest-sources.ts";
import { createDigests } from "./verbs/digests.ts";
import { createDiscover } from "./verbs/discover.ts";
import { createDocuments } from "./verbs/documents.ts";
import { createFields, createSuggest } from "./verbs/fields.ts";
import { createFindCharacters } from "./verbs/find-characters.ts";
import { createImages } from "./verbs/images.ts";
import { createKnn } from "./verbs/knn.ts";
import { createSearch } from "./verbs/search.ts";
import { createSimilarArt } from "./verbs/similar-art.ts";
import { createSimilarCharacters } from "./verbs/similar-characters.ts";
import { createSourceState } from "./verbs/source-state.ts";
import { createSpaceStatus } from "./verbs/space-status.ts";

// The unified search runs its own instances of the siblings over the person's-search context, so only the person's search
// surface refuses as downloading or unavailable; the service's own siblings keep waiting for a model, as a chat turn's
// recall needs.
function unifiedSearch(base: SearchContext, coverage: ReturnType<typeof createDigestSourceCoverage>): SearchService["search"] {
  const ctx = forPersonSearch(base);
  const knn = createKnn(ctx);
  const verbs = {
    knn,
    findCharacters: createFindCharacters(ctx, knn),
    discover: createDiscover(ctx),
    corpus: createCorpus(ctx, coverage),
    images: createImages(ctx),
    documents: createDocuments(ctx),
    fields: createFields(ctx),
  };
  return createSearch(ctx, verbs, coverage);
}

export function createSearchService(input: DbAssemblyInput<SearchContext>): SearchService {
  const ctx: SearchContext = { ...input, db: databaseForOwner(input.db) };
  const knn = createKnn(ctx);
  const findCharacters = createFindCharacters(ctx, knn);
  const digests = createDigests(ctx);
  const coverage = createDigestSourceCoverage(ctx);
  const corpus = createCorpus(ctx, coverage);
  const images = createImages(ctx);
  const discover = createDiscover(ctx);
  const documents = createDocuments(ctx);
  return {
    resolveCorpusSourceState: createSourceState(input),
    knn,
    findCharacters,
    digests,
    corpus,
    images,
    fields: createFields(ctx),
    suggest: createSuggest(ctx),
    discover,
    documents,
    similarCharacters: createSimilarCharacters(ctx),
    similarArt: createSimilarArt(ctx),
    search: unifiedSearch(ctx, coverage),
    spaceStatus: createSpaceStatus(ctx),
  };
}
