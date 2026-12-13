// The rerank task on the openai-compat wire — a plain `POST <baseUrl>/<features.rerankPath>` (the wire has no
// SDK rerank model) → `{ results: [{ index, relevance_score }] }`, which vLLM's `/rerank` and OpenRouter's `/rerank`
// both answer. The request body is the server's (`features.rerankRequest`): vLLM's sends a side with an image as a
// ScoreMultiModalParam content array and an instruction for an instruction-aware model; OpenRouter's takes a string
// query and each document as a string or `{ text, image }`, with no instruction field. The engine's `index` is into
// the sent slice, mapped back to the caller's stable ids.
//
// The window guard is client-side: the text sides are clamped to `capability.rerank.maxInputTokens`
// (query to at most half, each document to what the query left) and the engine is asked for nothing, because a
// `truncate_prompt_tokens` knob turns an over-window pair from a fast 400 into an unbounded hang. A clamp is
// legitimate on a scoring pass (nothing is persisted) and is logged.
//
// The user's own body and the row's include/exclude pair ride the POST, as on every route with a body (D311).

import type { EmbeddingBatchObservation } from "@orb/contracts/embeddings";
import type { RerankRequestShape, Task } from "@orb/contracts/inference";
import { RERANK_REQUEST } from "@orb/contracts/inference";
import type { RerankHit, RerankResult } from "@orb/contracts/providers";
import type { RerankDocument, RerankQuery } from "@orb/contracts/role-clients";
import { clampToTokenBudget, estimateTokens, safeTokenWindow } from "@orb/kit/tokens";
import { z } from "zod";
import {
  fetchJson,
  logTaskWarnings,
  providerErrorOf,
  providerLogger,
  RERANK_CLAMPED_EVENT,
  requestDeadline,
  resolvedScrubSet,
  TRAILING_SLASH_RE,
} from "#backends/http";
import { reportedCostOf } from "#backends/language-model";
import { embeddingCostOf } from "#backends/wire";
import type { ReportedServedModel, RerankRequest, RerankSide, ScrubbedText } from "#contract";
import { embedRequestTimeoutMs, ownText, ProviderError } from "#contract";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import type { ChatContentPart } from "#src/contract/wire-vocabulary.ts";
import { CHAT_PART_TYPE, imageUrlPart, reportedCountSchema } from "#src/contract/wire-vocabulary.ts";
import { toImageUrl } from "#src/plan/media.ts";
import { NO_CHAT_BODY } from "#src/plan/turns.ts";
import type { ModelCall, RerankDeps } from "./contract.ts";
import { taskHeadersOf, taskPostFetch } from "./model.ts";

const RERANK_SCAFFOLD_RESERVE_TOKENS = 128;
// The `ModelCall.api` a rerank send names on its capture entry.
const RERANK_API = "rerank" satisfies Task;

const rerankResponseSchema = z.looseObject({
  results: z.array(z.looseObject({ index: z.number(), relevance_score: z.number() })),
  // `search_units` is what a per-search-unit fee multiplies (OpenRouter's Cohere and Bedrock rerankers).
  usage: z.looseObject({ total_tokens: reportedCountSchema, search_units: reportedCountSchema }).nullish().catch(null),
});
type RerankResponse = z.infer<typeof rerankResponseSchema>;

interface ScoreParam {
  readonly content: ChatContentPart[];
}

function scorable(doc: RerankDocument, multimodal: boolean): boolean {
  return (doc.text !== undefined && doc.text.trim().length > 0) || (multimodal && doc.image !== undefined);
}

async function toScoreParam(text: string | undefined, image: RerankDocument["image"], normalize: NormalizeImageBytes): Promise<ScoreParam> {
  const content: ChatContentPart[] = [];
  if (image !== undefined) {
    content.push(imageUrlPart(await toImageUrl(image, normalize)));
  }
  if (text !== undefined && text.trim().length > 0) {
    content.push({ type: CHAT_PART_TYPE.text, text });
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
  readonly side: RerankSide;
  readonly index: number;
  readonly chars: number;
  readonly clampedToChars: number;
  readonly budget: number;
}

function clampToWindow(req: RerankRequest, docs: readonly RerankDocument[], maxInputTokens: number, warn: (entry: ClampLog) => void): ClampedSides {
  const budget = safeTokenWindow(maxInputTokens) - RERANK_SCAFFOLD_RESERVE_TOKENS;
  const clampSide = (text: string, sideBudget: number, side: RerankSide, index: number): string => {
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

// One reranker call is one batch: the sent documents are its inputs, and the wire states a total token count and, on a
// server that bills by search unit, the units. A router that states the charge (OpenRouter's `usage.cost`) is the spend, ahead
// of any price the connection declares.
function batchObservationOf(
  req: RerankRequest,
  docs: readonly RerankDocument[],
  response: RerankResponse,
  at: number,
): ReportedServedModel<EmbeddingBatchObservation> {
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
  readonly label: ScrubbedText;
}

// vLLM's sides: plain strings on a text-only pass, ScoreMultiModalParam arrays once any image rides.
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

// OpenRouter's sides: the query is text only, a document with an image is `{ text?, image }`, and no instruction rides.
async function textQueryImageDocumentsBody({ req, docs, sides, normalize, label }: BodyArgs): Promise<Record<string, unknown>> {
  if (typeof req.query !== "string" && req.query.image !== undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${label}: this server's rerank takes a text query, not an image` });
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
  [RERANK_REQUEST.scoreParams]: scoreParamsBody,
  [RERANK_REQUEST.textQueryImageDocuments]: textQueryImageDocumentsBody,
};

export async function runOpenAiCompatRerank(req: RerankRequest<"openai-compat">, deps: RerankDeps): Promise<RerankResult> {
  const { connection } = req;
  const label = ownText`${connection.providerId} rerank (${connection.model})`;
  try {
    return await rerank(req, deps, label);
  } catch (err) {
    throw providerErrorOf(err, label, connection, deps.now);
  }
}

async function rerank(req: RerankRequest<"openai-compat">, deps: RerankDeps, label: ScrubbedText): Promise<RerankResult> {
  const { connection } = req;
  const path = connection.features.rerankPath;
  if (path === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${label}: the connection's row declares no rerank path` });
  }
  if (connection.capability.kind !== "rerank") {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`${label}: the connection's model is a ${connection.capability.kind} model, not a reranker`,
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
    log.emit("warn", ownText`${RERANK_CLAMPED_EVENT}`, { model: connection.model, ...entry }),
  );
  if (sides.queryText.trim().length === 0 && !multimodal) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${label}: the query has no text and the model scores text only` });
  }
  const shape = connection.features.rerankRequest;
  if (shape === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${label}: the connection's row states no rerank request body` });
  }
  const sideBody = await RERANK_BODIES[shape]({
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
  const deadline = requestDeadline(req.signal, embedRequestTimeoutMs(connection.features), deps.scheduleTimeout);
  try {
    const result = await fetchJson({
      fetch: taskPostFetch(call),
      now: deps.now,
      url: `${connection.baseUrl.replace(TRAILING_SLASH_RE, "")}${path}`,
      method: "POST",
      headers: taskHeadersOf(call),
      body: { model: connection.model, ...sideBody, ...(req.topN !== undefined ? { top_n: req.topN } : {}) },
      secrets: resolvedScrubSet(connection),
      wire: connection.wire,
      label,
      signal: deadline.signal,
    });
    logTaskWarnings(log, connection.model, call.warnings);
    const response = rerankResponseSchema.parse(result.json);
    await req.embeddingAccounting?.recordBatch(batchObservationOf(req, docs, response, deps.now()));
    return toResult(response, docs, req);
  } finally {
    deadline.dispose();
  }
}
