// @subject packages/inference/src/catalog/endpoint.ts
// A hosted or llama.cpp row that states a modality word the closed tuple lacks has the word dropped from what the model
// carries. Each reader names the row and the word on the catalog warn line, as the OpenRouter reader does, and the row's
// known words still apply. A row with only known words reports nothing.

import type { ModelInfoApi } from "@orb/contracts/inference";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { unknownModalitiesLine } from "#inference/backends/wire/list-copy.ts";
import { fetchEndpointModels } from "#inference/catalog/endpoint.ts";
import { mintCatalogDial } from "#inference/contract/catalog-dial.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";

const CLOCK = createFrozenClock();

const BASE_URL = "http://8.8.8.8:9999/v1";
const UNKNOWN_WORD = "hologram";

interface ReaderCase {
  readonly name: string;
  readonly modelInfoApi: ModelInfoApi;
  readonly label: string;
  /** One row stating `modalities` under the reader's own spelling. */
  readonly row: (id: string, modalities: readonly string[]) => Record<string, unknown>;
}

const READERS: readonly ReaderCase[] = [
  {
    name: "NanoGPT",
    modelInfoApi: "nanogpt",
    label: "NanoGPT models",
    row: (id, modalities) => ({ id, architecture: { ["input_modalities"]: modalities, ["output_modalities"]: ["text"] } }),
  },
  {
    name: "LiteRouter",
    modelInfoApi: "literouter",
    label: "LiteRouter models",
    row: (id, modalities) => ({ id, type: "chat", ["input_modalities"]: modalities }),
  },
  {
    name: "DeepSeek",
    modelInfoApi: "deepseek",
    label: "DeepSeek models",
    row: (id, modalities) => ({ id, ["input_modalities"]: modalities }),
  },
  {
    name: "llama.cpp",
    modelInfoApi: "llama-cpp",
    label: "llama.cpp models",
    row: (id, modalities) => ({ id, architecture: { ["input_modalities"]: modalities } }),
  },
];

/** A server whose model list is `rows` and whose side lists and `/props` answer empty. */
function server(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input) => {
    const { pathname } = new URL(new Request(input).url);
    if (pathname === "/v1/models") {
      return Promise.resolve(Response.json({ data: rows }));
    }
    if (pathname === "/props") {
      return Promise.resolve(Response.json({ ["build_info"]: "b5000-abc" }));
    }
    return Promise.resolve(Response.json({ data: [] }));
  };
}

test.for(READERS)(
  "$name: an unknown input modality is named on the warn line with its row, and the known ones still apply",
  async ({ modelInfoApi, label, row }) => {
    const warnings: string[] = [];
    const models = await fetchEndpointModels({
      now: CLOCK.now,
      scheduleTimeout: () => () => undefined,
      dial: mintCatalogDial(
        server([row("vendor/plain", ["text", "image"]), row("vendor/holo", ["text", UNKNOWN_WORD, "image"])]),
        new AbortController().signal,
      ),
      baseUrl: BASE_URL,
      secret: null,
      secrets: NO_PROVIDER_SECRETS,
      modelInfoApi,
      warn: (message) => warnings.push(message),
    });

    // The control: the row with only known words is not named, and the unknown word's row keeps every known word.
    expect(warnings).toEqual([unknownModalitiesLine(label, 1, `vendor/holo: ${UNKNOWN_WORD}`)]);
    expect(models.find((model) => model.id === "vendor/holo")?.input).toEqual(["text", "image"]);
  },
);
