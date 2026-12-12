// @subject packages/inference/src/catalog/readers/openrouter.ts
// What the OpenRouter reader keeps of a row. A modality word the closed tuple lacks is named on the catalog's warn
// line with its row, and the row's known words still apply. A vendor flag no reader consumes is not parsed into the entry.
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { refusedLimitsLine, unknownModalitiesLine } from "#inference/backends/wire/list-copy.ts";
import { fetchOpenRouterCatalog } from "#inference/catalog/readers/openrouter.ts";
import { mintCatalogDial } from "#inference/contract/catalog-dial.ts";

const CLOCK = createFrozenClock();

const BASE_URL = "https://catalog.test/api/v1";
const LIST_LABEL = "OpenRouter models";

function host(rows: readonly Record<string, unknown>[]): typeof fetch {
  const emptyKindLists = (url: URL): boolean => url.searchParams.has("output_modalities");
  return (input, init) => {
    const url = new URL(new Request(input, init).url);
    return Promise.resolve(Response.json({ data: emptyKindLists(url) ? [] : rows }));
  };
}

async function read(
  rows: readonly Record<string, unknown>[],
): Promise<{ readonly entries: readonly Record<string, unknown>[]; readonly warnings: readonly string[] }> {
  const warnings: string[] = [];
  const catalog = await fetchOpenRouterCatalog({
    now: CLOCK.now,
    dial: mintCatalogDial(host(rows), new AbortController().signal),
    baseUrl: BASE_URL,
    warn: (message) => warnings.push(message),
  });
  if (!("complete" in catalog)) {
    throw new Error(`the catalog answered part of its lists: ${catalog.reason}`);
  }
  return { entries: catalog.complete, warnings };
}

function chatRow(id: string, input: readonly string[], output: readonly string[] = ["text"]): Record<string, unknown> {
  return { id, architecture: { ["input_modalities"]: input, ["output_modalities"]: output } };
}

test("an unknown input modality is named on the warn line with its row, and the entry keeps the words as stated", async () => {
  const { entries, warnings } = await read([chatRow("vendor/plain", ["text", "image"]), chatRow("vendor/holo", ["text", "hologram", "image"])]);

  // The control: the row with only known words is not named, so the line names the one unknown word's row alone. The
  // entry stores the row's words as stated; the closed tuple filters them where a capability reads them.
  expect(warnings).toEqual([unknownModalitiesLine(LIST_LABEL, 1, "vendor/holo: hologram")]);
  expect(entries.find((entry) => entry["id"] === "vendor/holo")?.["inputModalities"]).toEqual(["text", "hologram", "image"]);
});

test("an unknown output modality is named, and the output words that mark a kind are not", async () => {
  const { warnings } = await read([
    chatRow("vendor/odd-output", ["text"], ["text", "smell"]),
    chatRow("vendor/embedder", ["text"], ["embeddings"]),
    chatRow("vendor/ranker", ["text"], ["rerank"]),
  ]);
  expect(warnings).toEqual([unknownModalitiesLine(LIST_LABEL, 1, "vendor/odd-output: smell")]);
});

test("a row stating is_moderated reads as the same entry without it", async () => {
  const withFlag = { ...chatRow("vendor/moderated", ["text"]), ["top_provider"]: { ["max_completion_tokens"]: 4096, ["is_moderated"]: true } };
  const { entries } = await read([withFlag]);

  // The control: the neighbouring field of the same object is still read.
  expect(entries[0]).toMatchObject({ id: "vendor/moderated", maxCompletionTokens: 4096 });
  expect(entries[0]).not.toHaveProperty("isModerated");
});

test("a window that is not a positive whole number, or an output cap above the window, reads as assumed and is named", async () => {
  const limited = (id: string, window: unknown, cap: unknown): Record<string, unknown> => ({
    ...chatRow(id, ["text"]),
    ["context_length"]: window,
    ["top_provider"]: { ["max_completion_tokens"]: cap },
  });
  const { entries, warnings } = await read([
    limited("vendor/fraction", 8192.5, 1024),
    limited("vendor/negative", -1, 1024),
    limited("vendor/cap-above", 8192, 16_384),
    limited("vendor/sound", 8192, 4096),
  ]);
  const limits = entries.map((entry) => [entry["id"], entry["contextLength"], entry["maxCompletionTokens"]]);
  // The control: the sound row keeps both limits, and a refused window leaves the cap it states.
  expect(limits).toEqual([
    ["vendor/fraction", null, 1024],
    ["vendor/negative", null, 1024],
    ["vendor/cap-above", 8192, null],
    ["vendor/sound", 8192, 4096],
  ]);
  expect(warnings).toEqual([
    refusedLimitsLine(LIST_LABEL, 3, "vendor/fraction: context_length; vendor/negative: context_length; vendor/cap-above: top_provider.max_completion_tokens"),
  ]);
});
