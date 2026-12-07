// An OpenAI-compatible `GET /v1/models` — the list for a hosted `openai-compatible` row (the provider's
// fixed URL) or an `auth: endpoint` row (the CONNECTION's URL, fetched SERVER-SIDE because a browser cannot
// reach a user's loopback box). The generic list yields ids plus a window when the server reports one; a
// row whose folded `features.modelInfoApi` names a server's native API reads that beside the list for what
// the list lacks (D292): the window the server runs and the trained maximum, the model's kind and an embedder's
// measured width, whether it takes tools or an image, which forced tool choices the server honours, whether a
// trailing assistant row is continued, and the server's sampler defaults. Every native read is optional
// evidence: a server that does not answer it still lists, the reason goes to `warn`, and the facts stay unreported.
// This file dispatches on `modelInfoApi`; each reader lives in its own `catalog/endpoint-<reader>.ts` file.

import { z } from "zod";
import { authHeaders, openAiPath } from "../backends/http/fetch-json.ts";
import { MODELS_PATH } from "../backends/http/wire-literals.ts";
import { decodeRows, reportSkipped } from "../backends/wire/list-rows.ts";
import { listEnvelopeOf } from "../backends/wire/model-listing.ts";
import type { EndpointFetchArgs } from "../contract/catalog.ts";
import { assertNever } from "../contract/errors.ts";
import type { EndpointModel } from "../contract/runtime.ts";
import { listedIdSchema } from "../contract/runtime.ts";
import { boundedRead, isProbeModel, listedWindow, listSchema, nativeRead, nativeReader, withStated } from "./endpoint-read.ts";
import { LLAMA_CPP_ROUTER_ROLE, llamaCppPropsSchema } from "./llama-cpp-props.ts";
import { fetchDeepSeekModels } from "./reader-deepseek.ts";
import { koboldCppModelFacts, withKoboldCppInfo } from "./reader-koboldcpp.ts";
import { fetchLiteRouterModels } from "./reader-literouter.ts";
import { llamaCppProbedFacts, withLlamaCppInfo } from "./reader-llama-cpp.ts";
import { lmStudioModelFacts, withLmStudioInfo } from "./reader-lm-studio.ts";
import { fetchNanoGptModels } from "./reader-nanogpt.ts";
import { ollamaLateFacts, withOllamaInfo } from "./reader-ollama.ts";
import type { LimitField } from "./rows.ts";
import { refusedLimits, reportRefusedLimits, retirementOf, STATED_DATE, STATED_LIMIT } from "./rows.ts";

// A window that is not a positive whole number states nothing: the row still lists, with its window assumed and the
// refused value named on the warn line.
const LISTED_WINDOW_FIELDS: readonly LimitField[] = [["max_model_len"], ["context_length"], ["max_context_length"]];
const rowSchema = z.looseObject({
  id: listedIdSchema,
  max_model_len: STATED_LIMIT,
  context_length: STATED_LIMIT,
  max_context_length: STATED_LIMIT,
  /** The day OpenAI shuts the model down; `null` when none is announced. */
  shutdown_date: STATED_DATE,
});

export async function fetchEndpointModels(args: EndpointFetchArgs): Promise<EndpointModel[]> {
  if (args.modelInfoApi === "nanogpt") {
    return await fetchNanoGptModels(args);
  }
  if (args.modelInfoApi === "literouter") {
    return await fetchLiteRouterModels(args);
  }
  if (args.modelInfoApi === "deepseek") {
    return await fetchDeepSeekModels(args);
  }
  const listed = await boundedRead(args, {
    url: openAiPath(args.baseUrl, MODELS_PATH),
    headers: authHeaders(args.secret, args.headers),
    label: "endpoint models",
  });
  const listedRows = listEnvelopeOf(listSchema, listed, "endpoint models").data;
  const { rows: raw, skipped } = decodeRows(listedRows, rowSchema);
  reportSkipped(args.warn, "endpoint models", listedRows.length, skipped);
  reportRefusedLimits(args.warn, "endpoint models", refusedLimits(listedRows, LISTED_WINDOW_FIELDS));
  const rows = raw.map((row): EndpointModel => {
    const retirement = retirementOf(row.shutdown_date);
    return {
      id: row.id,
      contextLength: row.max_model_len ?? row.context_length ?? row.max_context_length ?? null,
      ...(retirement === undefined ? {} : { retirement }),
    };
  });
  switch (args.modelInfoApi) {
    case undefined:
      // No native API, so a model has nothing of its own to probe, and the one window the list states is the one
      // the server runs the model at on every route.
      return rows.map((row) => withStated(row, { embedInputTokens: listedWindow(row), ...(isProbeModel(args, row.id) ? { probed: true } : {}) }));
    case "ollama":
      return await withOllamaInfo(args, rows);
    case "llama-cpp":
      return await withLlamaCppInfo(args, raw, rows);
    case "koboldcpp":
      return await withKoboldCppInfo(args, rows);
    case "lm-studio":
      return await withLmStudioInfo(args, rows);
    default:
      return assertNever(args.modelInfoApi, "model info api");
  }
}

/** One listed model's own probes, for a model the cached list has not probed yet (another model on the server
 *  warmed it): the row with its probed facts merged. */
export async function probeListedModel(args: EndpointFetchArgs, row: EndpointModel): Promise<EndpointModel> {
  return withStated(row, await listedModelFacts(args, row));
}

async function listedModelFacts(args: EndpointFetchArgs, row: EndpointModel): Promise<Partial<EndpointModel>> {
  switch (args.modelInfoApi) {
    case undefined:
    case "nanogpt":
    case "literouter":
    case "deepseek":
      return { probed: true };
    case "ollama":
      return await ollamaLateFacts(args, row);
    case "lm-studio":
      return await lmStudioModelFacts(args, row);
    case "llama-cpp": {
      const props = await nativeRead(args, () => nativeReader(args)("/props").then((json) => llamaCppPropsSchema.parse(json)));
      return await llamaCppProbedFacts(args, row, props !== null && props.role !== LLAMA_CPP_ROUTER_ROLE);
    }
    case "koboldcpp":
      return await koboldCppModelFacts(args, row);
    default:
      return assertNever(args.modelInfoApi, "model info api");
  }
}
