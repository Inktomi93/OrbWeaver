// The rerank task on the openai-compat wire — a plain `POST <baseUrl>/<features.rerankPath>` (the wire has no
// SDK rerank model) → `{ results: [{ index, relevance_score }] }`, which vLLM's `/rerank` and OpenRouter's `/rerank`
// both answer. The request body is the server's (`features.rerankRequest`): vLLM's sends a side with an image as a
// ScoreMultiModalParam content array and an instruction for an instruction-aware model; OpenRouter's takes a string
// query and each document as a string or `{ text, image }`, with no instruction field. The engine's `index` is into
// the SENT slice, mapped back to the CALLER's stable ids.
//
// THE WINDOW GUARD IS CLIENT-SIDE: the text sides are clamped to `capability.rerank.maxInputTokens`
// (query to at most half, each document to what the query left) and the engine is asked for NOTHING — the
// `truncate_prompt_tokens` knob turned an over-window pair from a fast 400 into an unbounded hang. A clamp is
// legitimate on a SCORING pass (nothing persisted) and is LOGGED.
//
// The user's own body and the row's include/exclude pair ride the POST, as on every route with a body (D311).

import type { EmbeddingBatchObservation } from "@orb/contracts/embeddings";
import type { RerankRequestShape } from "@orb/contracts/inference";
import type { RerankHit, RerankResult } from "@orb/contracts/providers";
import type { RerankDocument, RerankQuery } from "@orb/contracts/role-clients";
import { clampToTokenBudget, estimateTokens } from "@orb/kit/tokens";
import { z } from "zod";
import type { RerankRequest } from "#contract";
import { ProviderError } from "#contract";
import type { ModelCall, RerankDeps } from "#src/contract/openai-backend.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { toImageUrl } from "#src/plan/media.ts";
import { NO_CHAT_BODY } from "#src/plan/turns.ts";
import { authHeaders, fetchJson } from "../http/fetch-json.ts";
import { logTaskWarnings, providerLogger } from "../http/provider-log.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { TRAILING_SLASH_RE } from "../http/wire-literals.ts";
import { reportedCostOf } from "../v4/result.ts";
import { embeddingCostOf } from "../wire/embedding-cost.ts";
import { taskPostFetch } from "./model.ts";

const RERANK_SCAFFOLD_RESERVE_TOKENS = 128;
/** The {@link ModelCall.api} a rerank send names on its capture entry. */
const RERANK_API = "rerank";

const rerankResponseSchema = z.looseObject({
  results: z.array(z.looseObject({ index: z.number(), relevance_score: z.number() })),
  /** `search_units` is what a per-search-unit fee multiplies (OpenRouter's Cohere and Bedrock rerankers). */
  usage: z.looseObject({ total_tokens: z.number().optional(), search_units: z.int().nonnegative().optional() }).optional(),
});
type RerankResponse = z.infer<typeof rerankResponseSchema>;

type ContentPart = { readonly type: "text"; readonly text: string } | { readonly type: "image_url"; readonly image_url: { readonly url: string } };
interface ScoreParam {
  readonly content: ContentPart[];
}

function scorable(doc: RerankDocument, multimodal: boolean): boolean {
  return (doc.text !== undefined && doc.text.trim().length > 0) || (multimodal && doc.image !== undefined);
}

async function toScoreParam(text: string | undefined, image: RerankDocument["image"], normalize: NormalizeImageBytes): Promise<ScoreParam> {
  const content: ContentPart[] = [];
  if (image !== undefined) {
    content.push({ type: "image_url", image_url: { url: await toImageUrl(image, normalize) } });
  }
  if (text !== undefined && text.trim().length > 0) {
    content.push({ type: "text", text });
  }
  return { content };
}

function queryTextOf(query: RerankQuery): string {
  return typeof query === "string" ? query : (query.text ?? "");
}

interface ClampedSides {
  readonly queryText: string;
  readonly docTexts: readonly (string | undefined)[];
}

interface ClampLog {
  readonly side: "query" | "document";
  readonly index: number;
  readonly chars: number;
  readonly clampedToChars: number;
  readonly budget: number;
}

function clampToWindow(req: RerankRequest, docs: readonly RerankDocument[], maxInputTokens: number, warn: (entry: ClampLog) => void): ClampedSides {
  const budget = maxInputTokens - RERANK_SCAFFOLD_RESERVE_TOKENS;
  const clampSide = (text: string, sideBudget: number, side: "query" | "document", index: number): string => {
    const clamped = clampToTokenBudget(text, sideBudget);
    if (clamped.length !== text.length) {
      warn({ side, index, chars: text.length, clampedToChars: clamped.length, budget: sideBudget });
    }
    return clamped;
  };
  const queryText = clampSide(queryTextOf(req.query), Math.floor(budget / 2), "query", 0);
  const docBudget = budget - estimateTokens(queryText);
  return { queryText, docTexts: docs.map((doc, i) => (doc.text === undefined ? undefined : clampSide(doc.text, docBudget, "document", i))) };
}

function toResult(response: RerankResponse, documents: readonly RerankDocument[], req: RerankRequest): RerankResult {
  const hits: RerankHit[] = response.results
    .flatMap((r) => {
      const doc = documents[r.index];
      return doc === undefined ? [] : [{ id: doc.id, score: r.relevance_score }];
    })
    .sort((a, b) => b.score - a.score);
  return {
    hits: req.topN === undefined ? hits : hits.slice(0, Math.max(0, req.topN)),
  };
}

/** One reranker call is one batch: the sent documents are its inputs, and the wire states a total token count and, on a
 *  server that bills by search unit, the units. A router that states the charge (OpenRouter's `usage.cost`) is the spend, ahead
 *  of any price the connection declares. */
function batchObservationOf(req: RerankRequest, docs: readonly RerankDocument[], response: RerankResponse, at: number): EmbeddingBatchObservation {
  const totalTokens = response.usage?.total_tokens ?? null;
  const searchUnits = response.usage?.search_units ?? null;
  const carriesImage = (typeof req.query !== "string" && req.query.image !== undefined) || docs.some((doc) => doc.image !== undefined);
  return {
    inputCount: docs.length,
    inputModalities: carriesImage ? ["image", "text"] : ["text"],
    servedModel: null,
    usage: { promptTokens: null, totalTokens },
    tokenDetails: null,
    cost: embeddingCostOf({
      promptTokens: totalTokens,
      requestUnits: searchUnits,
      pricing: req.connection.features.pricing,
      measured: reportedCostOf(response.usage),
      textOnly: !carriesImage,
      at,
    }),
  };
}

interface BodyArgs {
  readonly req: RerankRequest;
  readonly docs: readonly RerankDocument[];
  readonly sides: ClampedSides;
  readonly normalize: NormalizeImageBytes;
  readonly instructionAware: boolean;
  readonly label: string;
}

/** vLLM's sides: plain strings on a text-only pass, ScoreMultiModalParam arrays once any image rides. */
async function scoreParamsBody({ req, docs, sides, normalize, instructionAware }: BodyArgs): Promise<Record<string, unknown>> {
  const instruction = req.instruction !== undefined && instructionAware ? { instruction: req.instruction } : {};
  const queryHasImage = typeof req.query !== "string" && req.query.image !== undefined;
  if (!(queryHasImage || docs.some((doc) => doc.image !== undefined))) {
    return { query: sides.queryText, documents: sides.docTexts.map((text) => text ?? ""), ...instruction };
  }
  const query = typeof req.query === "string" ? sides.queryText : await toScoreParam(sides.queryText, req.query.image, normalize);
  const documents = await Promise.all(docs.map((doc, i) => toScoreParam(sides.docTexts[i], doc.image, normalize)));
  return { query, documents, ...instruction };
}

/** OpenRouter's sides: the query is text only, a document with an image is `{ text?, image }`, and no instruction rides. */
async function textQueryImageDocumentsBody({ req, docs, sides, normalize, label }: BodyArgs): Promise<Record<string, unknown>> {
  if (typeof req.query !== "string" && req.query.image !== undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: this server's rerank takes a text query, not an image` });
  }
  const documents = await Promise.all(
    docs.map(async (doc, i) => {
      const text = sides.docTexts[i];
      if (doc.image === undefined) {
        return text ?? "";
      }
      const image = await toImageUrl(doc.image, normalize);
      return text === undefined || text.trim().length === 0 ? { image } : { text, image };
    }),
  );
  return { query: sides.queryText, documents };
}

const RERANK_BODIES: Readonly<Record<RerankRequestShape, (args: BodyArgs) => Promise<Record<string, unknown>>>> = {
  "score-params": scoreParamsBody,
  "text-query-image-documents": textQueryImageDocumentsBody,
};

export async function runOpenAiCompatRerank(req: RerankRequest, deps: RerankDeps): Promise<RerankResult> {
  const { connection } = req;
  const label = `${connection.providerId} rerank (${connection.model})`;
  const path = connection.features.rerankPath;
  if (path === undefined || connection.baseUrl === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: the connection's row declares no rerank path` });
  }
  if (connection.capability.kind !== "rerank") {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `${label}: the connection's model is a ${connection.capability.kind} model, not a reranker`,
    });
  }
  const capability = connection.capability.rerank;
  const multimodal = capability.input.includes("image");
  const docs = req.documents.filter((doc) => scorable(doc, multimodal));
  if (docs.length === 0) {
    return { hits: [] };
  }
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const sides = clampToWindow(req, docs, capability.maxInputTokens, (entry) =>
    log.emit("warn", "provider.rerank-clamped", { model: connection.model, ...entry }),
  );
  if (sides.queryText.trim().length === 0 && !multimodal) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: the query has no text and the model scores text only` });
  }
  const sideBody = await RERANK_BODIES[connection.features.rerankRequest ?? "score-params"]({
    req,
    docs,
    sides,
    normalize: deps.normalize,
    instructionAware: capability.instructionAware,
    label,
  });
  const call: ModelCall = {
    connection,
    deps: deps.transport,
    label,
    api: RERANK_API,
    plan: null,
    chatBody: NO_CHAT_BODY,
    foldSameRole: false,
    replyImages: false,
    warnings: [],
  };
  const result = await fetchJson({
    fetch: taskPostFetch(call),
    url: `${connection.baseUrl.replace(TRAILING_SLASH_RE, "")}${path}`,
    method: "POST",
    headers: authHeaders(connection.credential.secret, connection.transport?.headers),
    body: { model: connection.model, ...sideBody, ...(req.topN !== undefined ? { top_n: req.topN } : {}) },
    secrets: resolvedScrubSet(connection),
    wire: connection.wire,
    label,
    signal: req.signal,
  });
  logTaskWarnings(log, connection.model, call.warnings);
  const response = rerankResponseSchema.parse(result.json);
  await req.embeddingAccounting?.recordBatch(batchObservationOf(req, docs, response, deps.now()));
  return toResult(response, docs, req);
}
