// The accessible names the Corpus list and browse view print. A zero-import leaf, so a spec's node side reads them without
// loading the component graph.

/** A room pair's name: both rooms, the relation badge it shows, how similar they read, what a press does, and its
 *  place in the list where another pair reads the same. */
export function corpusRoomPairName({
  left,
  right,
  badge,
  similarity,
  position,
}: {
  readonly left: string;
  readonly right: string;
  readonly badge: string | undefined;
  readonly similarity: string;
  readonly position: string | undefined;
}): string {
  return `${left} ↔ ${right}, ${badge === undefined ? "" : `${badge}, `}${similarity} similar: compare rooms${position === undefined ? "" : ` · ${position}`}`;
}

/** Why the rerank switch is off while the owner has no Rerank model bound. */
export const CORPUS_RERANK_UNSET_REASON = "No Rerank model is set.";

/** The Corpus search target select. */
export const CORPUS_SEARCH_TARGET_NAME = "Search target";

/** The browse view's catalog region. */
export const CORPUS_DISTILLED_CATALOG_NAME = "Distilled catalog";
export const CORPUS_MODE_NAME = "Corpus mode";
export const CORPUS_SEARCH_NAME = "Search your corpus";

/** What a card search prints above the text matches it shows while semantic search cannot serve, for each cause. The
 *  search asks again on its own and turns semantic when the cause clears. */
export const CORPUS_KEYWORD_FALLBACK_TEXT = {
  indexing: "Indexing. Showing text matches for now.",
  reindexing: "Re-indexing for your new embedding model. Showing text matches for now.",
  downloading: "Downloading the search model. Showing text matches for now.",
  unavailable: "The embedding model is unavailable. Showing text matches for now.",
} as const;

/** What a target with no keyword index prints while semantic search cannot serve it, for each cause. Re-indexing reads the
 *  rebuild's own state instead (`SEARCH_PAUSED_COPY`). The search asks again on its own. */
export const CORPUS_SEMANTIC_PAUSED_TEXT = {
  indexing: "Indexing your library. Search by meaning starts when it finishes.",
  downloading: "Downloading the search model. Search runs when it finishes.",
  unavailable: "The embedding model is unavailable, so search by meaning is paused.",
} as const;

/** What a meaning-search target prints when it answers nothing. */
export const CORPUS_NO_RESULT_TEXT = "No result in this preview.";

/** What the text target and the card fallback say of how far the text search looked. */
export function corpusTextCoverageText(shown: number, matching: number, indexed: number): string {
  return `Text search matches the words in your cards, with prefix and fuzzy matching. Showing ${shown} of ${matching} matching cards from ${indexed} indexed cards.`;
}

/** What the text target says of its reach when nothing matched. */
export function corpusTextCoverageNoneText(indexed: number): string {
  return `Text search looked through ${indexed} indexed cards.`;
}

/** What the text target says it does, under a query that matched nothing. */
export const CORPUS_TEXT_NO_MATCH_HELP =
  "Text search matches the words in your cards, with prefix and fuzzy matching. Check the spelling, or try Memories or Scenes. Those search by meaning.";

/** What a meaning target says under a query that matched nothing. */
export const CORPUS_MEANING_NO_MATCH_HELP =
  "This target searches by meaning, not exact words. Try a fuller phrase, or another target: Text searches the words in your cards.";

/** What the text target prints when no text matched `query`. */
export function corpusLexicalNoMatchText(label: string, query: string): string {
  return `Nothing in your ${label.toLowerCase()} matched “${query}”.`;
}

/** The result list's live announcement: how many rows it renders, for which target, and whether none matched strongly. */
export function corpusResultsStatusText(count: number, label: string, nearestOnly: boolean): string {
  const noun = count === 1 ? "result" : "results";
  return nearestOnly ? `${count} nearest ${noun} in ${label}: nothing matched strongly` : `${count} ${noun} in ${label}`;
}

/** The Explore overview's shelf of invested but quiet characters, each tile a door to that character's dossier. */
export const CORPUS_GEM_TILES_NAME = "Invested but quiet characters";

/** The Explore overview's list of model routes, each row a door to that route's artifact. */
export const CORPUS_MODEL_ROUTES_NAME = "Model routes";

/** The browse view's way out of a facet combination that matches no character. */
export const CORPUS_CLEAR_FILTERS_NAME = "Clear filters";

/** What the browse view says when its facets, not an empty library, emptied the catalog. */
export const CORPUS_FILTERED_MISS_TEXT = "No character in your catalog matches the current filters.";

/** The door to the overview where a library is sorted, on every pane that waits on it. */
export const CORPUS_SORTING_DOOR_NAME = "Go to sorting";

/** What each readiness rail row calls its pass, keyed by the stage id `CORPUS_READINESS_STAGE_IDS` lists. */
export const CORPUS_STAGE_LABELS = {
  families: "Visual families",
  distilled: "Distilled: genre, tone, pitch",
  storyThemes: "Story themes",
  keywords: "Keywords",
  duplicates: "Near-duplicates",
} as const;

/** The Corpus context band's tabs. Explore's analysis tabs and the subject's evidence tab. */
export const CORPUS_CONTEXT_TAB_LABELS = {
  evidence: "Evidence",
  archetypes: "Archetypes",
  visuals: "Visuals",
  map: "Map",
  similarity: "Similarity",
  compare: "Compare",
} as const;

/** The parameter selects of the Archetypes and Similarity tabs and of the browse view. */
export const CORPUS_PARAM_NAMES = {
  clusters: "Clusters",
  minSimilarity: "Min similarity",
  sort: "Sort",
  genre: "Genre",
  setting: "Setting",
  cooccursWith: "Cooccurs with",
} as const;

/** The topbar door that opens Insights' character list on a phone, which lands on the dashboard. */
export const CORPUS_INSIGHTS_LIST_DOOR_NAME = "Characters";

/** The Corpus home's kicker over its headline. */
export const CORPUS_UNDERSTANDING_HEADING = "Library understanding";

/** A readiness row's datum for a pass that ran and found nothing. */
export const CORPUS_NONE_FOUND_TEXT = "none found";

/** A browse facet's option: the value and how many characters carry it. */
export function corpusFacetOptionLabel(value: string, count: number): string {
  return `${value} (${String(count)})`;
}

/** What a browse row says in place of an elevator pitch when its card has no distilled facet. */
export const CORPUS_NOT_DISTILLED_TEXT = "Not distilled";

/** The Similarity tab's line when no pair clears the threshold. */
export const CORPUS_NO_SIMILARITY_EDGES_TEXT = "No similarity edges at this threshold.";

/** The press that opens a search result's coverage note. */
export const CORPUS_SEARCH_DISCLOSURE_NAME = "How search works";

/** The readiness rail's list of analysis passes. */
export const CORPUS_READINESS_RAIL_NAME = "Analysis passes";

/** A readiness row's door to Chat memory when its pass reads chat summaries and memory is off. */
export const CORPUS_TURN_ON_MEMORY_NAME = "Turn on chat memory";

/** The line of a pass only the box owner may run. */
export const CORPUS_BOX_OWNER_RUNS_PASS_TEXT = "The box owner runs this pass";

/** The line of a pass that is running now, in place of its door. */
export const CORPUS_PASS_RUNNING_TEXT = "Running";

/**
 * What each corpus read is called in its failure line, `queryFailedLabel(CORPUS_READ_LABELS.x)`. One entry per read a
 * spec makes fail; a surface passes its entry to `QueryErrorState`.
 */
export const CORPUS_READ_LABELS = {
  archetypes: "archetypes",
  artArchetypes: "the art archetypes",
  writingArchetypes: "the writing archetypes",
  catalogFilters: "your catalog filters",
  similarityGraph: "the similarity graph",
  neverPlayedCharacters: "your never-played characters",
  modelUsage: "your model usage",
  topKeywords: "your top keywords",
  storyThemeDrift: "story-theme drift",
  similarArt: "the similar art",
  comparison: "that comparison",
  search: "the search",
} as const;
