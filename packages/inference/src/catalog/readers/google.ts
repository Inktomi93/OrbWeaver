// Native discovery contributes API-advertised limits and methods; curated rows own model capabilities. Each row
// of the list decodes alone: one the schema cannot read is skipped and reported, never fatal to the page.
import type { ModelCatalogEntry, ModelListing, ProviderId, Wire } from "@orb/contracts/inference";
import { z } from "zod";
import { googleBaseUrl, googleModelId } from "#backends/google";
import { fetchJson } from "#backends/http";
import { bareCatalogEntry, decodeRows, failedListing, listEnvelopeOf, listingOf, reportSkipped } from "#backends/wire";
import { curatedOutputModalities } from "#capability";
import type { ModelsDial } from "#src/contract/diagnostics.ts";
import { ProviderError } from "#src/contract/errors.ts";

const GOOGLE_WIRE: Wire = "google-generative-ai";

/** The fields of one listed model this reader keeps. */
const modelRowSchema = z
  .object({
    name: z.string(),
    displayName: z.string().optional(),
    inputTokenLimit: z.number().positive().optional(),
    outputTokenLimit: z.number().positive().optional(),
    supportedGenerationMethods: z.array(z.string()),
    thinking: z.boolean().optional(),
    maxTemperature: z.number().optional(),
    topP: z.number().optional(),
    topK: z.number().optional(),
  })
  .strip();
type GoogleModelRow = z.infer<typeof modelRowSchema>;

const modelsSchema = z
  .object({
    models: z.array(z.unknown()),
    nextPageToken: z.string().optional(),
  })
  .strip();

/** A listed row as a catalog entry. The list states no output, and a speech or music model lists with the same
 *  method as a chat model, so a generation row's output is what the curated rows state for it on this provider. */
function catalogEntry(row: GoogleModelRow, provider: ProviderId): ModelCatalogEntry[] {
  let kind: ModelCatalogEntry["kind"];
  if (row.supportedGenerationMethods.includes("embedContent")) {
    kind = "embedding";
  } else if (row.supportedGenerationMethods.includes("generateContent")) {
    kind = "generation";
  }
  if (kind === undefined) {
    return [];
  }
  const id = googleModelId(row.name);
  const output = kind === "generation" ? curatedOutputModalities({ model: id, route: { provider, wire: GOOGLE_WIRE } }) : undefined;
  return [
    {
      ...bareCatalogEntry({ id, name: row.displayName, contextLength: row.inputTokenLimit ?? null }),
      kind,
      ...(output === undefined ? {} : { outputModalities: [...output] }),
      google: { thinking: row.thinking, maxTemperature: row.maxTemperature, topP: row.topP, topK: row.topK },
      maxCompletionTokens: row.outputTokenLimit ?? null,
    },
  ];
}

/** A draft may name no server yet; a list read needs one. */
function dialUrl(dial: ModelsDial): string {
  if (dial.baseUrl === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google connection carries no base URL" });
  }
  return dial.baseUrl;
}

export async function fetchGoogleModels(dial: ModelsDial, fetchImpl: typeof fetch, provider: ProviderId): Promise<ModelCatalogEntry[]> {
  if (dial.secret === null || dial.secret.length === 0) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google model discovery requires an API key" });
  }
  const rows: ModelCatalogEntry[] = [];
  const skipped: string[] = [];
  let listed = 0;
  const seen = new Set<string>();
  let pageToken: string | undefined;
  do {
    const url = new URL(`${googleBaseUrl(dialUrl(dial))}/models`);
    if (pageToken !== undefined) {
      url.searchParams.set("pageToken", pageToken);
    }
    const result = await fetchJson({
      fetch: fetchImpl,
      url: url.toString(),
      headers: { "x-goog-api-key": dial.secret },
      secrets: dial.secrets,
      label: dial.label,
      wire: "google-generative-ai",
      signal: dial.signal,
    });
    const page = listEnvelopeOf(modelsSchema, result.json, dial.label);
    const decoded = decodeRows(page.models, modelRowSchema);
    rows.push(...decoded.rows.flatMap((row) => catalogEntry(row, provider)));
    skipped.push(...decoded.skipped);
    listed += page.models.length;
    pageToken = page.nextPageToken;
    if (pageToken !== undefined) {
      if (seen.has(pageToken)) {
        throw new ProviderError({ kind: "invalid", retryable: false, message: "Google model discovery repeated a page token" });
      }
      seen.add(pageToken);
    }
  } while (pageToken !== undefined);
  reportSkipped(dial.warn, dial.label, listed, skipped);
  return rows;
}

export async function listGoogleModels(dial: ModelsDial, fetchImpl: typeof fetch, provider: ProviderId): Promise<ModelListing> {
  // optional discovery returns `failedListing(err, secrets)`, i.e. `{ listed: false, reason }` with the scrubbed reason (backends/wire/model-listing.ts), which the model picker shows as its failed arm; explicit model entry remains available. Ends if discovery becomes required.
  try {
    return listingOf(await fetchGoogleModels(dial, fetchImpl, provider), { route: { provider, wire: GOOGLE_WIRE }, label: dial.label, warn: dial.warn });
  } catch (err) {
    return failedListing(err, dial.secrets);
  }
}
