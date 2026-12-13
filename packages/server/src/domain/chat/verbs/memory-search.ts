// Retrieval runs on the space of the consenting host the caller names; the query embeds on that host's encoder, so
// the caller's consent read is the only way a host reaches it.
import type { ChatMemorySearchDeps, ChatMemorySearchOps } from "../contract/memory-search.ts";
/** Retain score-only digest projection and the narrow, observable space-refusal degrade. */
export function createChatMemorySearchOps(deps: ChatMemorySearchDeps): ChatMemorySearchOps {
  return {
    // The scored projection: identity + BOTH ranking numbers, and deliberately NOT the hit's `text` (memory
    // resolves its own digest bodies from the pool it already loaded — the seam carries what recall must
    // EXPLAIN, never a second copy of the content).
    // The SPACE refusals degrade here rather than faulting the turn (`retrieval-degrade.ts` states
    // the whole boundary): a mid-move or unbound vector space is an ordinary owner state, and the user hears
    // about it through the episode this reports into. Every other search failure still propagates.
    searchDigests: async (query, events): ReturnType<ChatMemorySearchOps["searchDigests"]> => {
      const hits = await deps.withRetrievalDegrade(
        async () =>
          await deps.digests(
            query,
            events === undefined ? undefined : { onRerankUnavailable: events.onRerankUnavailable, onModelDownloading: events.onModelDownloading },
          ),
        { empty: [], onIndexUnavailable: events?.onIndexUnavailable },
      );
      return hits.map((h) => ({ blockKey: h.blockKey, score: h.score, relevance: h.relevance }));
    },
  };
}
