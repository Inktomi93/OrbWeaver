// @subject packages/inference-next/src/catalog/openrouter.ts
// What the OpenRouter reader keeps of a row. A modality word the closed tuple lacks is named on the catalog's warn
// line with its row, and the row's known words still apply. A vendor flag no reader consumes is not parsed into the entry.
import { expect, test } from "@orb/testkit/node";
import { fetchOpenRouterCatalog } from "#inference-next/catalog/openrouter.ts";

const BASE_URL = "https://catalog.test/api/v1";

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
    fetch: host(rows),
    baseUrl: BASE_URL,
    signal: new AbortController().signal,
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

test("an unknown input modality is named on the warn line with its row, and the known ones still apply", async () => {
  const { entries, warnings } = await read([chatRow("vendor/plain", ["text", "image"]), chatRow("vendor/holo", ["text", "hologram", "image"])]);

  // The control: the row with only known words reports nothing, and the unknown word's row keeps every known one.
  expect(warnings).toEqual([
    expect.stringMatching(/^inference: OpenRouter models: 1 rows state a modality the app does not know and ignores — vendor\/holo: hologram$/u),
  ]);
  expect(entries.find((entry) => entry["id"] === "vendor/holo")?.["inputModalities"]).toEqual(["text", "hologram", "image"]);
});

test("an unknown output modality is named, and the output words that mark a kind are not", async () => {
  const { warnings } = await read([
    chatRow("vendor/odd-output", ["text"], ["text", "smell"]),
    chatRow("vendor/embedder", ["text"], ["embeddings"]),
    chatRow("vendor/ranker", ["text"], ["rerank"]),
  ]);
  expect(warnings).toEqual([expect.stringMatching(/ — vendor\/odd-output: smell$/u)]);
});

test("a row stating is_moderated reads as the same entry without it", async () => {
  const withFlag = { ...chatRow("vendor/moderated", ["text"]), ["top_provider"]: { ["max_completion_tokens"]: 4096, ["is_moderated"]: true } };
  const { entries } = await read([withFlag]);

  // The control: the neighbouring field of the same object is still read.
  expect(entries[0]).toMatchObject({ id: "vendor/moderated", maxCompletionTokens: 4096 });
  expect(entries[0]).not.toHaveProperty("isModerated");
});
