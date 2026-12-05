// @subject packages/inference/src/catalog/google.ts
// Google's native model list is decoded row by row: a row the schema cannot read costs that row, never the page.
// The surviving models still list and still resolve, and the skip is reported on the catalog's warn line with the
// count and the field that could not be read. A speech model, which the list names with a chat model's method, lists
// with the audio output its curated row states.
import type { ModelListing } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { NO_PROVIDER_SECRETS } from "#inference/backends/http/sanitize.ts";
import { fetchGoogleModels } from "#inference/catalog/google.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const GOOGLE_PROVIDER = "google";
const GOOD_MODEL = "gemini-good";
const GENERATE_CONTENT = "generateContent";

/** The page: one good row, and one whose method list is a string where the wire states an array. */
const GOOD_ROW = { ["name"]: `models/${GOOD_MODEL}`, ["supportedGenerationMethods"]: [GENERATE_CONTENT] };
const UNREADABLE_ROW = { ["name"]: "models/gemini-unreadable", ["supportedGenerationMethods"]: GENERATE_CONTENT };
const PAGE = { models: [GOOD_ROW, UNREADABLE_ROW] };

/** Google's native list host: every dial answers the same page. */
function googleHost(): typeof fetch {
  return () => Promise.resolve(Response.json(PAGE));
}

/** The built-in row's base URL: the decoder builds its URL from it, and the scripted host never dials it. */
function googleBaseUrl(): string {
  const row = BUILTIN_PROVIDERS.find((provider) => provider.id === GOOGLE_PROVIDER);
  if (row?.baseUrl === undefined) {
    throw new Error("the built-in Google row carries no baseUrl");
  }
  return row.baseUrl;
}

test("a Google row the schema cannot read is skipped and reported, and never costs the models beside it", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: GOOGLE_PROVIDER, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: GOOGLE_PROVIDER, credentialId: credential.id, baseUrl: null, model: GOOD_MODEL });
  // The saved row's model list still lists the readable model.
  const listing: ModelListing = await root.services.connection.catalogModels({ principal, connectionId: row.id, signal: new AbortController().signal });
  expect(listing.listed ? listing.models.map((model) => model.id) : []).toEqual([GOOD_MODEL]);

  // The same read names the skip on the catalog's warn line: the count, and the field that could not be read.
  const warnings: string[] = [];
  await fetchGoogleModels(
    {
      baseUrl: googleBaseUrl(),
      secret: RUNTIME_KEY,
      secrets: NO_PROVIDER_SECRETS,
      label: "Google models",
      signal: new AbortController().signal,
      warn: (message) => warnings.push(message),
    },
    host,
    providerIdSchema.parse(GOOGLE_PROVIDER),
  );
  expect(warnings).toEqual([
    expect.stringMatching(/^inference: Google models: skipped 1 of 2 rows the schema cannot read — models\/gemini-unreadable: supportedGenerationMethods: /u),
  ]);
});

test("a Google speech model lists with audio output, and a chat model beside it with none stated", async () => {
  const speech = "gemini-3.8-flash-tts";
  const page = { models: [GOOD_ROW, { ["name"]: `models/${speech}`, ["supportedGenerationMethods"]: [GENERATE_CONTENT] }] };
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(page)) });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: GOOGLE_PROVIDER,
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });
  const outputs = listing.listed ? listing.models.map((model) => [model.id, model.outputModalities]) : listing;
  expect(outputs).toEqual([
    [GOOD_MODEL, []],
    [speech, ["audio"]],
  ]);
});
