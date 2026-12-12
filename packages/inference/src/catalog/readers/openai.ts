// OpenAI's own model list: the generic OpenAI shape plus the day OpenAI shuts a model down (`shutdown_date`), which no
// other server sends.

import { z } from "zod";
import { authHeaders, MODELS_PATH, openAiPath } from "#backends/http";
import { decodeRows, listEnvelopeOf, reportSkipped } from "#backends/wire";
import { ownText } from "#contract";
import { boundedRead, isProbeModel, listSchema, withStated } from "#src/catalog/endpoint-read.ts";
import { retirementOf, STATED_DATE } from "#src/catalog/rows.ts";
import type { EndpointFetchArgs, ModelInfoReader } from "#src/contract/catalog.ts";
import type { EndpointModel } from "#src/contract/runtime.ts";
import { listedIdSchema } from "#src/contract/runtime.ts";

const LABEL = ownText`OpenAI models`;

// The fields this reader keeps: the id, and the shutdown day (`null` when none is announced).
const openAiRowSchema = z.looseObject({ id: listedIdSchema, shutdown_date: STATED_DATE });

async function fetchOpenAiModels(args: EndpointFetchArgs): Promise<EndpointModel[]> {
  const listed = await boundedRead(args, { url: openAiPath(args.baseUrl, MODELS_PATH), headers: authHeaders(args.secret, args.headers), label: LABEL });
  const listedRows = listEnvelopeOf(listSchema, listed, LABEL, args.secrets).data;
  const { rows, skipped } = decodeRows(listedRows, openAiRowSchema);
  reportSkipped(args.warn, LABEL, listedRows.length, skipped);
  return rows.map((row) => {
    const retirement = retirementOf(row.shutdown_date);
    // The list states no window, and a model has nothing of its own to probe.
    return withStated(
      { id: row.id, contextLength: null, ...(retirement === undefined ? {} : { retirement }) },
      { probed: isProbeModel(args, row.id) ? true : undefined },
    );
  });
}

export const openAiReader: ModelInfoReader = { list: fetchOpenAiModels };
