// An OpenAI-compatible `GET /v1/models` — the list for a hosted `openai-compatible` row (the provider's
// fixed URL) or an `auth: endpoint` row (the CONNECTION's URL, fetched SERVER-SIDE because a browser cannot
// reach a user's loopback box). The generic list yields ids plus a window when the server reports one; a
// row whose folded `features.modelInfoApi` names a vendor reads through that vendor's reader instead: its own list,
// or its server's native API beside the generic list for what the list lacks (D292): the window the server runs and
// the trained maximum, the model's kind and an embedder's measured width, whether it takes tools or an image, which
// forced tool choices the server honours, whether a trailing assistant row is continued, and the server's sampler
// defaults. Every native read is optional evidence: a server that does not answer it still lists, the reason goes to
// `warn`, and the facts stay unreported. The readers are `MODEL_INFO_READERS` in `catalog/readers/index.ts`.

import { z } from "zod";
import { authHeaders, MODELS_PATH, openAiPath } from "#backends/http";
import { decodeRows, listEnvelopeOf, reportSkipped } from "#backends/wire";
import { ownText } from "#contract";
import type { EndpointFetchArgs, ModelInfoReader } from "../contract/catalog.ts";
import type { EndpointModel } from "../contract/runtime.ts";
import { listedIdSchema } from "../contract/runtime.ts";
import { boundedRead, isProbeModel, listedWindow, listSchema, withStated } from "./endpoint-read.ts";
import { MODEL_INFO_READERS } from "./readers/index.ts";
import type { LimitField } from "./rows.ts";
import { refusedLimits, reportRefusedLimits, STATED_LIMIT } from "./rows.ts";

// A window that is not a positive whole number states nothing: the row still lists, with its window assumed and the
// refused value named on the warn line.
const LISTED_WINDOW_FIELDS: readonly LimitField[] = [["max_model_len"], ["context_length"], ["max_context_length"]];
const rowSchema = z.looseObject({
  id: listedIdSchema,
  max_model_len: STATED_LIMIT,
  context_length: STATED_LIMIT,
  max_context_length: STATED_LIMIT,
});

function readerOf(args: Pick<EndpointFetchArgs, "modelInfoApi">): ModelInfoReader | undefined {
  const api = args.modelInfoApi;
  return api === undefined ? undefined : MODEL_INFO_READERS[api];
}

export async function fetchEndpointModels(args: EndpointFetchArgs): Promise<EndpointModel[]> {
  const reader = readerOf(args);
  if (reader !== undefined && "list" in reader) {
    return await reader.list(args);
  }
  const listed = await boundedRead(args, {
    url: openAiPath(args.baseUrl, MODELS_PATH),
    headers: authHeaders(args.secret, args.headers),
    label: ownText`endpoint models`,
  });
  const listedRows = listEnvelopeOf(listSchema, listed, ownText`endpoint models`, args.secrets).data;
  const { rows: raw, skipped } = decodeRows(listedRows, rowSchema);
  reportSkipped(args.warn, "endpoint models", listedRows.length, skipped);
  reportRefusedLimits(args.warn, "endpoint models", refusedLimits(listedRows, LISTED_WINDOW_FIELDS));
  const rows = raw.map((row): EndpointModel => ({ id: row.id, contextLength: row.max_model_len ?? row.context_length ?? row.max_context_length ?? null }));
  if (reader === undefined) {
    // No native API, so a model has nothing of its own to probe, and the one window the list states is the one the
    // server runs the model at on every route.
    return rows.map((row) => withStated(row, { embedInputTokens: listedWindow(row), ...(isProbeModel(args, row.id) ? { probed: true } : {}) }));
  }
  return await reader.beside(args, { raw, rows });
}

/** Whether a listed model's own probe can state facts its list row lacks: only a reader with a `probe` has one, so a
 *  row its list left unprobed under any other reader already holds every fact it will get. */
export function probesListedModels(args: Pick<EndpointFetchArgs, "modelInfoApi">): boolean {
  return readerOf(args)?.probe !== undefined;
}

/** One listed model's own probes, for a model the cached list has not probed yet (another model on the server
 *  warmed it): the row with its probed facts merged. */
export async function probeListedModel(args: EndpointFetchArgs, row: EndpointModel): Promise<EndpointModel> {
  const probe = readerOf(args)?.probe;
  return withStated(row, probe === undefined ? { probed: true } : await probe(args, row));
}
