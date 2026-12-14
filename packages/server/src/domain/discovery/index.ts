// domain/discovery — front door: the only legal external import; re-exports the slice's public surface.
// similarArt is NOT here by design — "more like this avatar" is retrieval, built as search.similarArt
// (the dossier client queries it directly); discovery's image analytics stay retrieval-free.
//
// TWO TYPED ERRORS, wired (superseding the same day's zero-error state). The 08-03 deletion of
// `DiscoveryError` was correct — it was a class with no throw site — and the header that replaced it read the
// absence as law. The failure-path audit found one path where the absence was the DEFECT: the on-demand
// single-card distill (`suggestCharacterTags`) contained its own failure and answered 200 with `{distilled: 0,
// failed: 1}`, so the editor's "Suggest tags" button went quiet and told the user nothing. `contract/errors.ts`
// carries exactly the two errors that path throws — `DistillFailedError` (the summarizer produced nothing
// usable) and `CardNotDistillableError` (the card is name-only, so every facet would be INVENTED; owner
// ruling) — and nothing else; its third refusal reuses the house `DomainNotFoundError` for the leak-free
// ownership collapse the cross-tenant sweep requires, and that belt runs BEFORE both content verdicts.
//
// Everything else in this domain still mints nothing, and that IS the law:
//   • a compute pass's engine/infra fault PROPAGATES unchanged (themes/generate, the workload runners);
//   • an LLM validation failure DEGRADES to a result that CARRIES the degrade as data — never a silent
//     substitution (`ComparisonNarrative.degraded`, `AskCardAnswer.degraded`, verbs/analyze.ts);
//   • the BATCH distill CONTAINS a per-card failure (the card is absent from `DistillStats.distilled`) and counts a
//     name-only card in `DistillStats.skipped`, surfaced by the workload's progress line (a sweep reports, never
//     aborts) — only the single-card narrow throws;
//   • an empty / degenerate corpus is a zero-count result, not a fault (the substrate is total on empty input).
// Growing this taxonomy further needs a convicted path with a throw site AND a surfaced client state — a class
// with neither is the exact lie that was deleted.

export { IMAGE_FACET_KEYS } from "./contract/params.ts";
export type { DiscoveryAssemblyContext, DiscoveryService, DiscoveryWorkloadDeps } from "./contract/service.ts";
/** The bulk-pass announce audience — every owner with corpus rows. Exported for the composition root, which
 *  binds it as the `listCorpusOwners` op BOTH this domain's analytics passes and embeddings' `index` sweep
 *  close over (event-bus coverage survey §2.5/F6). */
export { distinctCorpusOwners } from "./persistence/embed-store-reads.ts";

export { createDiscoveryService } from "./service.ts";
export { archetypeMemberSchema, archetypeSchema, modelRoutingRowSchema, visualArchetypeSchema } from "./substrate/artifacts.ts";
export {
  askCardAnswerSchema,
  browseCharactersPageSchema,
  browseSortSchema,
  catalogStatsSchema,
  characterComparisonDeepSchema,
  characterComparisonSchema,
  characterDossierSchema,
  characterFacetsSchema,
  characterSummaryViewSchema,
  corpusPointSchema,
  DISCOVERY_GRAPH_MAX_NODES,
  DISCOVERY_LIST_MAX_LIMIT,
  distillStatsSchema,
  duplicateCharacterPairSchema,
  duplicateChatPairSchema,
  forgottenGemSchema,
  homeViewSchema,
  imageDuplicatePairSchema,
  imageFacetMemberSchema,
  imageFacetsSchema,
  imageSkipSchema,
  keywordCountSchema,
  portraitAlignmentReportSchema,
  similarChatSchema,
  similarityGraphSchema,
  swipeHotspotSchema,
  themeDetailSchema,
  themeDriftBucketSchema,
} from "./substrate/index.ts";
export { createDossierNeighbors } from "./verbs/dossier-neighbors.ts";
export { createResolveOwnedDistillates } from "./verbs/resolve-owned-distillates.ts";
export { createDiscoveryWorkloadContributions } from "./workload-contributions.ts";
