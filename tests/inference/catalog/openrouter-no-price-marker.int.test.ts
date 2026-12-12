// @subject packages/inference/src/catalog/readers/openrouter.ts
// OpenRouter states `-1` where a row has no price (its auto-routing rows). That is no rate: the reader reads it as
// unpriced and names the row on the catalog warn line, the resolve folds no route price from it, and a turn on it
// records cost `unrecorded` and never a negative figure. A stored snapshot that still carries a negative price is
// refused, so the next warm fetches the list again.

import { modelCatalogEntrySchema, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { OpenAiServer, RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { noPriceMarkersLine } from "#inference/backends/wire/list-copy.ts";
import { createMirror } from "#inference/catalog/mirror.ts";
import { fetchOpenRouterCatalog } from "#inference/catalog/readers/openrouter.ts";
import { mintCatalogDial } from "#inference/contract/catalog-dial.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const CLOCK = createFrozenClock();

const BASE_URL = "https://catalog.test/api/v1";
const LIST_LABEL = "OpenRouter models";
const AUTO = "openrouter/auto";
const PRICED = "vendor/priced";
const ARCHITECTURE = { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] };
const AUTO_ROW = { id: AUTO, architecture: ARCHITECTURE, pricing: { prompt: "-1", completion: "-1" } };
const PRICED_ROW = { id: PRICED, architecture: ARCHITECTURE, pricing: { prompt: "0.000001", completion: "0.000002" } };
const TOKENS_IN = 1000;
const TOKENS_OUT = 500;

function host(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input) => {
    const kindList = new URL(new Request(input).url).searchParams.has("output_modalities");
    return Promise.resolve(Response.json({ data: kindList ? [] : rows }));
  };
}

/** The catalog host for its list reads, and the chat server for the turns sent to it: each turn answers its one reply. */
function hostWithChat(rows: readonly Record<string, unknown>[], chat: OpenAiServer): typeof fetch {
  const list = host(rows);
  return (input, init) => {
    const request = new Request(input, init);
    return request.method === "GET" ? list(request) : chat.execute(request);
  };
}

test("a row stating -1 reads as unpriced and is named on the warn line, and a priced row beside it keeps its price", async () => {
  const warnings: string[] = [];
  const catalog = await fetchOpenRouterCatalog({
    now: CLOCK.now,
    dial: mintCatalogDial(host([AUTO_ROW, PRICED_ROW]), new AbortController().signal),
    baseUrl: BASE_URL,
    warn: (message) => warnings.push(message),
  });
  if (!("complete" in catalog)) {
    throw new Error(`the catalog answered part of its lists: ${catalog.reason}`);
  }
  expect(catalog.complete.find((entry) => entry.id === AUTO)).not.toHaveProperty("pricing");
  expect(catalog.complete.find((entry) => entry.id === PRICED)?.pricing).toEqual({ inputPerMTok: expect.closeTo(1, 9), outputPerMTok: expect.closeTo(2, 9) });
  expect(warnings).toEqual([noPriceMarkersLine(LIST_LABEL, 1, AUTO)]);
});

test("a turn on a -1 row records cost unrecorded, and a turn on a priced row records an estimate", async () => {
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ usage: { prompt: TOKENS_IN, completion: TOKENS_OUT } }), 2);
  await using root = await createRuntimeRoot({ providerFetch: hostWithChat([AUTO_ROW, PRICED_ROW], chat) });
  await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal: await root.principalFor(root.ownerId),
    providerId: OPENROUTER_PROVIDER_ID,
  });
  const turnCost = async (model: string): Promise<{ readonly costUsd: number | null; readonly costProvenance: string }> => {
    const connection = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model });
    const turn = await root.app.runtime.executor.runChatTurn({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
    });
    return { costUsd: turn.usage.costUsd, costProvenance: turn.usage.costProvenance };
  };

  expect(await turnCost(AUTO)).toEqual({ costUsd: null, costProvenance: "unrecorded" });
  // The control: the priced row folds a price, and the same turn on it is an estimate, 1000 in at $1 and 500 out at $2 per million.
  expect(await turnCost(PRICED)).toEqual({ costUsd: expect.closeTo(0.002, 9), costProvenance: "estimated" });
  // Both turns reached the chat edge, each on its own row.
  expect(recorded.map((request) => request.body["model"])).toEqual([AUTO, PRICED]);
});

test("a stored snapshot carrying a negative price is refused and the list is fetched again", async () => {
  const entry = {
    ...AUTO_ROW,
    name: AUTO,
    contextLength: null,
    pricing: { inputPerMTok: -1, outputPerMTok: -1 },
    inputModalities: ["text"],
    supportedParameters: [],
  };
  const store = new Map<string, string>([["catalog:openrouter", JSON.stringify({ fetchedAt: 1000, value: [entry] })]]);
  let dials = 0;
  const mirror = createMirror({
    key: "catalog:openrouter",
    schema: z.array(modelCatalogEntrySchema),
    deps: {
      fetch: host([PRICED_ROW]),
      now: () => 1000,
      snapshotStore: {
        read: (key) => Promise.resolve(store.get(key) ?? null),
        write: (key, value) => {
          store.set(key, value);
          return Promise.resolve();
        },
        deletePrefix: () => Promise.resolve(),
      },
      warn: () => undefined,
      onRevised: () => Promise.resolve(),
    },
  });
  const warmed = await mirror.warm(
    new AbortController().signal,
    (dial) => {
      dials += 1;
      return fetchOpenRouterCatalog({
        now: CLOCK.now,
        dial,
        baseUrl: BASE_URL,
        warn: () => undefined,
      });
    },
    NO_PROVIDER_SECRETS,
  );
  expect(dials).toBe(1);
  expect(warmed.ok ? warmed.value.map((row) => row.id) : []).toEqual([PRICED]);
});
