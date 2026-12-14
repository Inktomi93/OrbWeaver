import type { DigestSearchEvents, DigestSearchHit } from "@orb/contracts/search";
import type { RetrievalDegrade } from "#src/ports/search.ts";
import type { ChatContext, HostDigestQuery } from "./context.ts";

/** Search owns refusal classification; chat owns which room host supplies the retrieval space. */

export interface ChatMemorySearchDeps {
  /** Embeds the recall query on the consenting host's encoder and ranks that host's digest space. */
  readonly digests: (params: HostDigestQuery, events?: DigestSearchEvents | undefined) => Promise<DigestSearchHit[]>;
  readonly withRetrievalDegrade: RetrievalDegrade;
}
export type ChatMemorySearchOps = Pick<ChatContext, "searchDigests">;
