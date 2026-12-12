// @subject packages/inference/src/catalog/readers/google.ts
// Google's native model list is decoded row by row: a row the schema cannot read costs that row, never the page.
// The surviving models still list and still resolve, and the skip is reported on the catalog's warn line with the
// count and the field that could not be read. A speech model, which the list names with a chat model's method, lists
// with the audio output its curated row states. A family whose curated row says no task this app sends serves it is left
// off the list and named on the warn line; a family recorded as chat stays.
// Model ids: the rows are Google's recorded list, which names retired ids beside served ones (gemini-2.5-*, gemini-4-argon), so the list reader's skip and drop paths meet the ids the vendor lists.

import type { CatalogUnlisted, ModelListing } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, providerIdSchema, UNLISTED_REASONS } from "@orb/contracts/inference";
import { ownText } from "@orb/inference";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { skippedRowsLine } from "#inference/backends/wire/list-copy.ts";
import { fetchGoogleModels } from "#inference/catalog/readers/google.ts";
import { mintCatalogDial } from "#inference/contract/catalog-dial.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";
import { recordedGoogleModelsPage } from "./google-models-list.fixtures.ts";
import { unlistedEntriesOf, unlistedReasonsOf } from "./unlisted-line.fixtures.ts";

const CLOCK = createFrozenClock();

const GOOGLE_PROVIDER = "google";
const GOOD_MODEL = "gemini-good";
const GENERATE_CONTENT = "generateContent";
const LOG_SCAN_LIMIT = 200;
/** The label every Google list writes its log lines under. */
const GOOGLE_LIST_LABEL = `${GOOGLE_PROVIDER} models`;
const logEntrySchema = z.object({ msg: z.string() });

/** The messages a root's log holds, newest last. */
function loggedMessages(root: Awaited<ReturnType<typeof createRuntimeRoot>>): string[] {
  return root.observability.logLines(LOG_SCAN_LIMIT).flatMap((line) => {
    const entry = logEntrySchema.safeParse(JSON.parse(line));
    return entry.success ? [entry.data.msg] : [];
  });
}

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
      now: CLOCK.now,
      baseUrl: googleBaseUrl(),
      secret: RUNTIME_KEY,
      secrets: NO_PROVIDER_SECRETS,
      label: ownText`${GOOGLE_LIST_LABEL}`,
      dial: mintCatalogDial(host, new AbortController().signal),
      warn: (message) => warnings.push(message),
    },
    providerIdSchema.parse(GOOGLE_PROVIDER),
  );
  // The line ends in the schema's own words for the field, so the case pins everything before them.
  expect(warnings).toEqual([expect.stringContaining(skippedRowsLine(GOOGLE_LIST_LABEL, 1, 2, "models/gemini-unreadable: supportedGenerationMethods: "))]);
});

test("a Google speech model lists with audio output, and a chat model beside it with none stated", async () => {
  const speech = "gemini-3.8-flash-tts";
  const retired = "gemini-2.5-pro";
  const pages = {
    speech: { models: [GOOD_ROW, { ["name"]: `models/${speech}`, ["supportedGenerationMethods"]: [GENERATE_CONTENT] }] },
    withRetired: {
      models: [
        GOOD_ROW,
        { ["name"]: `models/${speech}`, ["supportedGenerationMethods"]: [GENERATE_CONTENT] },
        { ["name"]: `models/${retired}`, ["supportedGenerationMethods"]: [GENERATE_CONTENT] },
      ],
    },
  };
  let served: typeof pages.speech = pages.speech;
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(served)), logLevel: "warn" });
  const draft = async (): Promise<ModelListing> =>
    await root.services.connection.draftCatalogModels({
      principal: await root.principalFor(root.ownerId),
      providerId: GOOGLE_PROVIDER,
      key: RUNTIME_KEY,
      signal: new AbortController().signal,
    });
  const listing = await draft();
  const outputs = listing.listed ? listing.models.map((model) => [model.id, model.outputModalities]) : listing;
  expect(outputs).toEqual([
    [GOOD_MODEL, []],
    [speech, ["audio"]],
  ]);
  // A list that leaves nothing off writes nothing about the models it left off.
  expect(loggedMessages(root)).toEqual([]);

  // The control: the same root and key, with a retired family added to the list, writes the line, so the empty log above
  // is a list that left nothing off and not a log that never reads warnings.
  served = pages.withRetired;
  await draft();
  const [only, ...rest] = loggedMessages(root);
  expect(rest).toEqual([]);
  const entries = unlistedEntriesOf(only === undefined ? [] : [only], GOOGLE_LIST_LABEL, pages.withRetired.models.length, 1);
  expect(unlistedReasonsOf(entries)).toEqual({ reasons: [`${retired}: retired`], uncited: [] });
});

test("the ids Google's list still names but answers 404 for are left off the list and named, and a served id beside them stays", async () => {
  const retired = ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-4-argon"] as const;
  const served = ["gemini-3.1-flash-lite", "gemini-4-carbon"] as const;
  const page = recordedGoogleModelsPage([...retired, ...served]);
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(page)), logLevel: "warn" });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: GOOGLE_PROVIDER,
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });

  expect(listing.listed ? listing.models.map((model) => model.id) : listing).toEqual(["gemini-3.1-flash-lite", "gemini-4-carbon"]);
  const entries = unlistedEntriesOf(loggedMessages(root), GOOGLE_LIST_LABEL, page.models.length, retired.length);
  expect(unlistedReasonsOf(entries)).toEqual({ reasons: retired.map((id) => `${id}: retired`), uncited: [] });
});

/** One id of each family Google's list names with a chat model's method, as its model pages spell them, and why no list
 *  carries it, or `null` for a family recorded as chat. */
const LISTED_FAMILIES: readonly (readonly [string, CatalogUnlisted["reason"] | null])[] = [
  ["gemini-2.5-pro", "retired"],
  ["deep-research-preview-04-2026", "api-not-on-wire"],
  ["antigravity-preview-09-2026", "api-not-on-wire"],
  ["gemini-omni-1.2-flash", "api-not-on-wire"],
  ["gemini-3.5-transcribe", "input-no-task-sends"],
  ["gemini-robotics-er-2-preview", null],
  ["gemini-2.5-computer-use-preview-10-2025", null],
];

test("a Google family no task this app sends can use is left off the list and named, and a family recorded as chat stays", async () => {
  const page = { models: [GOOD_ROW, ...LISTED_FAMILIES.map(([id]) => ({ ["name"]: `models/${id}`, ["supportedGenerationMethods"]: [GENERATE_CONTENT] }))] };
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(page)), logLevel: "warn" });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: GOOGLE_PROVIDER,
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });

  expect(listing.listed ? listing.models.map((model) => model.id) : listing).toEqual([
    GOOD_MODEL,
    ...LISTED_FAMILIES.flatMap(([id, reason]) => (reason === null ? [id] : [])),
  ]);
  const unlisted = LISTED_FAMILIES.flatMap(([id, reason]) => (reason === null ? [] : [`${id}: ${reason}`]));
  const entries = unlistedEntriesOf(loggedMessages(root), GOOGLE_LIST_LABEL, page.models.length, unlisted.length);
  expect(unlistedReasonsOf(entries)).toEqual({ reasons: unlisted, uncited: [] });
  // Every reason a curated row can give is one this case lists a family for.
  expect(new Set(LISTED_FAMILIES.flatMap(([, reason]) => (reason === null ? [] : [reason])))).toEqual(new Set(UNLISTED_REASONS));
});

const PROVIDER_ID = providerIdSchema.parse(GOOGLE_PROVIDER);

/** Read Google's list over `host` with `secret`, naming the page tokens the reader asked for. */
function readList(host: typeof fetch, secret: string | null): ReturnType<typeof fetchGoogleModels> {
  return fetchGoogleModels(
    {
      now: CLOCK.now,
      baseUrl: googleBaseUrl(),
      secret,
      secrets: NO_PROVIDER_SECRETS,
      label: ownText`${GOOGLE_LIST_LABEL}`,
      dial: mintCatalogDial(host, new AbortController().signal),
      warn: () => undefined,
    },
    PROVIDER_ID,
  );
}

test.each([
  { why: "no key", secret: null },
  { why: "an empty key", secret: "" },
])("Google's list is refused with $why before any request is sent, and the same page lists under a key", async ({ secret }) => {
  const asked: string[] = [];
  const host: typeof fetch = (input) => {
    asked.push(String(input instanceof Request ? input.url : input));
    return Promise.resolve(Response.json(PAGE));
  };
  await expect(readList(host, secret)).rejects.toMatchObject({ kind: "invalid", retryable: false });
  expect(asked).toEqual([]);
  expect((await readList(host, RUNTIME_KEY)).map((entry) => entry.id)).toEqual([GOOD_MODEL]);
  expect(asked).toHaveLength(1);
});

test("a list longer than one page is read through its page tokens, and a repeated token is refused, not followed forever", async () => {
  const tokens: (string | null)[] = [];
  const paged: typeof fetch = (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const token = url.searchParams.get("pageToken");
    tokens.push(token);
    return Promise.resolve(
      Response.json(
        token === null
          ? { models: [GOOD_ROW], nextPageToken: "page-2" }
          : { models: [{ ["name"]: "models/gemini-second", ["supportedGenerationMethods"]: [GENERATE_CONTENT] }] },
      ),
    );
  };
  expect((await readList(paged, RUNTIME_KEY)).map((entry) => entry.id)).toEqual([GOOD_MODEL, "gemini-second"]);
  expect(tokens).toEqual([null, "page-2"]);

  const stuck: typeof fetch = () => Promise.resolve(Response.json({ models: [GOOD_ROW], nextPageToken: "same" }));
  await expect(readList(stuck, RUNTIME_KEY)).rejects.toMatchObject({
    kind: "invalid",
    retryable: false,
  });
});

test("a row that takes embedContent lists as an embedder, one that takes neither method is left off, and a chat row beside them stays", async () => {
  const page = {
    models: [
      GOOD_ROW,
      { ["name"]: "models/gemini-embed", ["supportedGenerationMethods"]: ["embedContent"] },
      { ["name"]: "models/gemini-batch-only", ["supportedGenerationMethods"]: ["batchGenerateContent"] },
    ],
  };
  const entries = await readList(() => Promise.resolve(Response.json(page)), RUNTIME_KEY);
  expect(entries.map((entry) => [entry.id, entry.kind])).toEqual([
    [GOOD_MODEL, "generation"],
    ["gemini-embed", "embedding"],
  ]);
});
