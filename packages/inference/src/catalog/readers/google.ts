// Native discovery contributes API-advertised limits and methods; curated rows own model capabilities. Each row
// of the list decodes alone: one the schema cannot read is skipped and reported, never fatal to the page.
import type { ModelCatalogEntry, ProviderId } from "@orb/contracts/inference";
import { modelIdSchema, WIRE } from "@orb/contracts/inference";
import { z } from "zod";
import { googleBaseUrl } from "#backends/google";
import type { ListedCatalogEntry } from "#backends/wire";
import { bareCatalogEntry, decodeRows, failedListing, listBaseUrl, listHeaders, listingOf, readPagedList, reportSkipped } from "#backends/wire";
import { curatedOutputModalities } from "#capability";
import type { ScrubbedListing } from "#contract";
import { ownText } from "#contract";
import type { LimitField } from "#src/catalog/rows.ts";
import { overWindowCaps, refusedLimits, reportRefusedLimits, STATED_FLAG, STATED_LIMIT, STATED_NUMBER, STATED_TEXT, statedLimits } from "#src/catalog/rows.ts";
import type { ModelsDial } from "#src/contract/diagnostics.ts";
import { ProviderError } from "#src/contract/errors.ts";
import { googleModelId } from "#src/contract/google-model.ts";

// The fields of one listed model this reader keeps.
const modelRowSchema = z
  .object({
    // The list spells the id behind `models/`; a row whose id is blank names no model and is skipped.
    name: z.string().transform(googleModelId).pipe(modelIdSchema),
    displayName: STATED_TEXT,
    inputTokenLimit: STATED_LIMIT,
    outputTokenLimit: STATED_LIMIT,
    supportedGenerationMethods: z.array(z.string()),
    thinking: STATED_FLAG,
    maxTemperature: STATED_NUMBER,
    topP: STATED_NUMBER,
    topK: STATED_NUMBER,
  })
  .strip();
type GoogleModelRow = z.infer<typeof modelRowSchema>;

const WINDOW_FIELD: LimitField = ["inputTokenLimit"];
const OUTPUT_FIELD: LimitField = ["outputTokenLimit"];

const modelsSchema = z
  .object({
    models: z.array(z.unknown()),
    nextPageToken: z.string().optional(),
  })
  .strip();

// A listed row as a catalog entry. The list states no output, and a speech or music model lists with the same
// method as a chat model, so a generation row's output is what the curated rows state for it on this provider.
function catalogEntry(row: GoogleModelRow, provider: ProviderId): ListedCatalogEntry[] {
  let kind: ModelCatalogEntry["kind"];
  if (row.supportedGenerationMethods.includes("embedContent")) {
    kind = "embedding";
  } else if (row.supportedGenerationMethods.includes("generateContent")) {
    kind = "generation";
  }
  if (kind === undefined) {
    return [];
  }
  const id = row.name;
  // The list's input limit is the model's one window for input and output together.
  const limits = statedLimits(row.inputTokenLimit, row.outputTokenLimit);
  const output = kind === "generation" ? curatedOutputModalities({ model: id, route: { provider, wire: WIRE.googleGenerativeAi } }) : undefined;
  return [
    {
      ...bareCatalogEntry({ id, name: row.displayName, contextLength: limits.window }),
      kind,
      ...(output === undefined ? {} : { outputModalities: [...output] }),
      google: { thinking: row.thinking, maxTemperature: row.maxTemperature, topP: row.topP, topK: row.topK },
      maxCompletionTokens: limits.output ?? null,
    },
  ];
}

const KEY_HEADER = "x-goog-api-key";

export async function fetchGoogleModels(dial: ModelsDial, provider: ProviderId): Promise<ListedCatalogEntry[]> {
  if (dial.secret === null || dial.secret.length === 0) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`Google model discovery requires an API key` });
  }
  const listed = await readPagedList({
    dial,
    wire: WIRE.googleGenerativeAi,
    headers: listHeaders(dial, { [KEY_HEADER]: dial.secret }),
    envelope: modelsSchema,
    urlOf: (pageToken) => {
      const url = new URL(`${googleBaseUrl(listBaseUrl(dial))}/models`);
      if (pageToken !== undefined) {
        url.searchParams.set("pageToken", pageToken);
      }
      return url.toString();
    },
    rowsOf: (page) => page.models,
    cursorOf: (page) => page.nextPageToken,
  });
  const { rows, skipped } = decodeRows(listed, modelRowSchema);
  reportSkipped(dial, dial.label, listed.length, skipped);
  reportRefusedLimits(dial, dial.label, [...refusedLimits(listed, [WINDOW_FIELD, OUTPUT_FIELD]), ...overWindowCaps(listed, WINDOW_FIELD, OUTPUT_FIELD)]);
  return rows.flatMap((row) => catalogEntry(row, provider));
}

export async function listGoogleModels(dial: ModelsDial, provider: ProviderId): Promise<ScrubbedListing> {
  // Discovery is optional: a failure is `{ listed: false, reason }` with the scrubbed reason, and an explicit model id still runs.
  try {
    return listingOf(await fetchGoogleModels(dial, provider), {
      route: { provider, wire: WIRE.googleGenerativeAi },
      label: dial.label,
      warn: dial.warn,
      secrets: dial.secrets,
    });
  } catch (err) {
    return failedListing(err, dial.secrets);
  }
}
