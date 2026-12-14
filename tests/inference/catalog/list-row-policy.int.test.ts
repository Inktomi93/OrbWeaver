// @subject packages/inference/src/catalog/readers/openrouter.ts
// @subject packages/inference/src/catalog/readers/google.ts
// One row policy for every catalog list reader: a field of the wrong shape states nothing and never costs its row, a
// listed price past what a hosted price can be states nothing, and a limit the list states that is no positive whole number
// is named on the warn line. A Google list sends the row's own headers beside its key, as the chat model does, and a paged
// list that repeats a cursor is refused. Entries: the OpenRouter catalog fetch and the Google list reader, each over a
// scripted host.

import { providerIdSchema } from "@orb/contracts/inference";
import { ownText } from "@orb/inference";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { fetchGoogleModels } from "#inference/catalog/readers/google.ts";
import { fetchOpenRouterCatalog } from "#inference/catalog/readers/openrouter.ts";
import { mintCatalogDial } from "#inference/contract/catalog-dial.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const CLOCK = createFrozenClock();

const BASE_URL = "https://catalog.test/api/v1";
const GOOGLE_BASE_URL = "https://google.test/v1beta";
const GOOGLE = providerIdSchema.parse("google");
const TEXT = { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] };
const KEY = "key-secret-value";

function openRouterHost(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input) => {
    const kindList = new URL(new Request(input).url).searchParams.has("output_modalities");
    return Promise.resolve(Response.json({ data: kindList ? [] : rows }));
  };
}

async function openRouterRows(rows: readonly Record<string, unknown>[], warnings: string[] = []): Promise<Awaited<ReturnType<typeof fetchOpenRouterCatalog>>> {
  return await fetchOpenRouterCatalog({
    now: CLOCK.now,
    dial: mintCatalogDial(openRouterHost(rows), new AbortController().signal),
    baseUrl: BASE_URL,
    warn: (message) => warnings.push(message),
  });
}

test("an OpenRouter price far above any hosted price states nothing, and the same row at a real price is priced", async () => {
  const catalog = await openRouterRows([
    // "10" dollars per token is a list typo for "0.00001": it would print millions of dollars per million tokens.
    { id: "vendor/typo", architecture: TEXT, pricing: { prompt: "10", completion: "0.00001" } },
    { id: "vendor/real", architecture: TEXT, pricing: { prompt: "0.000001", completion: "0.00001" } },
  ]);
  if (!("complete" in catalog)) {
    throw new Error(`the catalog answered part of its lists: ${catalog.reason}`);
  }
  const byId = new Map(catalog.complete.map((entry) => [entry.id, entry.pricing]));
  expect(byId.get("vendor/typo")?.inputPerMTok ?? null).toBeNull();
  expect(byId.get("vendor/real")?.inputPerMTok).toBeCloseTo(1, 9);
});

test("one wrong-typed field on an OpenRouter row leaves that fact unstated and keeps the row and its neighbours", async () => {
  const warnings: string[] = [];
  const catalog = await openRouterRows(
    [
      {
        id: "vendor/odd",
        architecture: { ["input_modalities"]: "text", ["output_modalities"]: ["text"] },
        pricing: { prompt: 1e-6, completion: "0.00001" },
        reasoning: { mandatory: true, ["supports_max_tokens"]: "yes", ["supported_efforts"]: ["low", "high"] },
      },
      { id: "vendor/plain", architecture: TEXT },
    ],
    warnings,
  );
  if (!("complete" in catalog)) {
    throw new Error(`the catalog answered part of its lists: ${catalog.reason}`);
  }
  const odd = catalog.complete.find((entry) => entry.id === "vendor/odd");
  expect(catalog.complete.map((entry) => entry.id)).toEqual(["vendor/odd", "vendor/plain"]);
  expect(odd?.reasoning).toMatchObject({ mandatory: true, supportedEfforts: ["low", "high"] });
  expect(odd?.reasoning?.supportsMaxTokens).toBeUndefined();
  expect(warnings).toEqual([]);
});

function googleHost(pages: readonly unknown[], seen: Headers[] = []): typeof fetch {
  let next = 0;
  return (input, init) => {
    seen.push(new Request(input, init).headers);
    const page = pages[Math.min(next, pages.length - 1)];
    next += 1;
    return Promise.resolve(Response.json(page));
  };
}

const GENERATE = ["generateContent"];

function googleDial(host: typeof fetch, warn?: (message: string) => void): Parameters<typeof fetchGoogleModels>[0] {
  return {
    now: CLOCK.now,
    baseUrl: GOOGLE_BASE_URL,
    secret: KEY,
    secrets: NO_PROVIDER_SECRETS,
    label: ownText`google models`,
    dial: mintCatalogDial(host, new AbortController().signal),
    ...(warn === undefined ? {} : { warn }),
  };
}

test("a Google row with a wrong-typed optional field keeps its model, and a limit that is no whole number is named on the warn line", async () => {
  const warnings: string[] = [];
  const entries = await fetchGoogleModels(
    googleDial(
      googleHost([
        {
          models: [
            { name: "models/gemini-odd", supportedGenerationMethods: GENERATE, thinking: "yes", topP: "high", inputTokenLimit: 0.5, outputTokenLimit: 8192 },
            { name: "models/gemini-plain", supportedGenerationMethods: GENERATE, inputTokenLimit: 1_000_000 },
          ],
        },
      ]),
      (message) => warnings.push(message),
    ),
    GOOGLE,
  );
  const [odd, plain] = entries;
  expect(entries.map((entry) => entry.id)).toEqual(["gemini-odd", "gemini-plain"]);
  expect([odd?.contextLength, odd?.maxCompletionTokens, odd?.google?.thinking, odd?.google?.topP]).toEqual([null, 8192, undefined, undefined]);
  expect(plain?.contextLength).toBe(1_000_000);
  expect(warnings).toEqual([expect.stringContaining("models/gemini-odd: inputTokenLimit")]);
});

test("a Google output cap above its own window states nothing and is named on the warn line, as every list reader's is", async () => {
  const warnings: string[] = [];
  const entries = await fetchGoogleModels(
    googleDial(
      googleHost([
        {
          models: [
            { name: "models/gemini-over", supportedGenerationMethods: GENERATE, inputTokenLimit: 32_768, outputTokenLimit: 65_536 },
            { name: "models/gemini-fits", supportedGenerationMethods: GENERATE, inputTokenLimit: 1_048_576, outputTokenLimit: 65_536 },
          ],
        },
      ]),
      (message) => warnings.push(message),
    ),
    GOOGLE,
  );
  expect(entries.map((entry) => [entry.id, entry.contextLength, entry.maxCompletionTokens])).toEqual([
    ["gemini-over", 32_768, null],
    ["gemini-fits", 1_048_576, 65_536],
  ]);
  expect(warnings).toEqual([expect.stringContaining("models/gemini-over: outputTokenLimit")]);
});

test("a Google model list carries the row's own headers beside its key, on every page", async () => {
  const seen: Headers[] = [];
  const pages = [
    { models: [{ name: "models/gemini-a", supportedGenerationMethods: GENERATE }], nextPageToken: "p2" },
    { models: [{ name: "models/gemini-b", supportedGenerationMethods: GENERATE }] },
  ];
  await using root = await createRuntimeRoot({ providerFetch: googleHost(pages, seen) });
  const principal = await root.principalFor(root.ownerId);
  const listing = await root.services.connection.draftCatalogModels({
    principal,
    providerId: "google",
    key: RUNTIME_KEY,
    headers: { ["x-gateway-tenant"]: "tenant-7" },
    signal: new AbortController().signal,
  });
  expect(listing.listed ? listing.models.map((model) => model.id) : listing).toEqual(["gemini-a", "gemini-b"]);
  expect(seen.map((headers) => [headers.get("x-goog-api-key"), headers.get("x-gateway-tenant")])).toEqual([
    [RUNTIME_KEY, "tenant-7"],
    [RUNTIME_KEY, "tenant-7"],
  ]);
});

test("a paged Google list that names a page token twice is refused rather than followed forever", async () => {
  const loop = { models: [{ name: "models/gemini-a", supportedGenerationMethods: GENERATE }], nextPageToken: "again" };
  await expect(fetchGoogleModels(googleDial(googleHost([loop])), GOOGLE)).rejects.toThrow("the list repeated a page cursor");
});

test("a paged Google list that keeps issuing fresh page tokens is refused at its page ceiling, not read until the caller gives up", async () => {
  let served = 0;
  const endless: typeof fetch = () => {
    served += 1;
    // A read with no ceiling would loop here forever; the host gives up long after any real list ends.
    if (served > 1000) {
      return Promise.reject(new Error("the read never stopped"));
    }
    return Promise.resolve(
      Response.json({ models: [{ name: `models/gemini-${served}`, supportedGenerationMethods: GENERATE }], nextPageToken: `page-${served}` }),
    );
  };
  const refusal = await fetchGoogleModels(googleDial(endless), GOOGLE).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  const ceiling = Number(refusal?.match(/ran past (\d+) pages/)?.[1]);
  expect(ceiling).toBeGreaterThan(1);
  expect(served).toBe(ceiling);
  // The control: a list that ends inside the ceiling is read whole.
  const finite = googleHost([
    { models: [{ name: "models/gemini-a", supportedGenerationMethods: GENERATE }], nextPageToken: "p2" },
    { models: [{ name: "models/gemini-b", supportedGenerationMethods: GENERATE }] },
  ]);
  const entries = await fetchGoogleModels(googleDial(finite), GOOGLE);
  expect(entries.map((entry) => entry.id)).toEqual(["gemini-a", "gemini-b"]);
});
