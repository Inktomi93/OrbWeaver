import type { RetrievalDegrade, SearchDigestHitsOp } from "@orb/contracts/search";
import type { ChatId, ConsentingHostId } from "@orb/kit/ids";
import type { ChatContext } from "./context.ts";

/** Search owns refusal classification; chat owns which room host supplies the retrieval space. */

export interface ChatMemorySearchDeps {
  /** The room's host when it consents; the retrieval embeds the query on that host's encoder. */
  readonly resolveHostUserId: (chatId: ChatId) => Promise<ConsentingHostId | null>;
  readonly digests: SearchDigestHitsOp<AbortSignal>;
  readonly withRetrievalDegrade: RetrievalDegrade;
}
export type ChatMemorySearchOps = Pick<ChatContext, "searchDigests">;
