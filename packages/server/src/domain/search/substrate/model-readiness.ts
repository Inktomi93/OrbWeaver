// The person's search surface answers at once while a built-in model it needs is still downloading, instead of holding
// the request for the whole download; the client shows the download and asks again. A chat turn's recall reaches the
// plain sibling verbs and waits for the model as it always has.
// The encoder is asked about only after the search's own resolve, so the query connection opens its credential once and
// the space keeps its own classification of a binding that does not resolve.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import { SEARCH_MODEL_DOWNLOADING, SearchError } from "../contract/errors.ts";
import type { QueryEmbedConnection, ResolveQueryConnection, SearchContext } from "../contract/service.ts";

const DOWNLOADING_MESSAGE = "a built-in search model is downloading — search again when it finishes";

/** `ctx` whose query-encoder resolve refuses as downloading while the resolved encoder is a built-in model on its way. */
export function withEncoderReadiness(ctx: SearchContext): SearchContext {
  async function resolveEmbeddingConnection(...args: Parameters<ResolveQueryConnection>): Promise<QueryEmbedConnection>;
  async function resolveEmbeddingConnection(
    ownerId: UserId,
    task: EmbeddingTask,
    call: Parameters<ResolveQueryConnection>[2] | { readonly signal: AbortSignal; readonly connectionId?: UserConnectionId | undefined },
  ): Promise<QueryEmbedConnection | null>;
  async function resolveEmbeddingConnection(
    ownerId: UserId,
    task: EmbeddingTask,
    call: { readonly signal: AbortSignal; readonly connectionId?: UserConnectionId | undefined },
  ): Promise<QueryEmbedConnection | null> {
    const connection = await ctx.resolveEmbeddingConnection(ownerId, task, call);
    if (connection !== null && (await ctx.searchModelReadiness.encoder(connection)) === "downloading") {
      throw new SearchError(SEARCH_MODEL_DOWNLOADING, DOWNLOADING_MESSAGE);
    }
    return connection;
  }
  return { ...ctx, resolveEmbeddingConnection };
}

/** Refuse as downloading while the owner's reranker is a built-in model on its way, for a search that reranks. */
export async function requireRerankerReady(ctx: SearchContext, params: Parameters<SearchContext["searchModelReadiness"]["reranker"]>[0]): Promise<void> {
  if ((await ctx.searchModelReadiness.reranker(params)) === "downloading") {
    throw new SearchError(SEARCH_MODEL_DOWNLOADING, DOWNLOADING_MESSAGE);
  }
}
