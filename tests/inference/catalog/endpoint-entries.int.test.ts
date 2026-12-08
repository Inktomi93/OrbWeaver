// @subject packages/inference/src/catalog/listing.ts
// A local server's list entry carries what its reader states: image input as an input modality, and tool support
// in `supportedParameters`, the seat the picker's chips read. A reader that states neither leaves both empty.
import type { ModelListing } from "@orb/contracts/inference";
import { TOOLS_PARAMETER, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { refusedLimitsLine, skippedRowsLine, unpinnedWindowLine } from "#inference/backends/wire/list-copy.ts";
import { createRuntimeRoot, RUNTIME_ENDPOINT } from "../roles/runtime.fixtures.ts";

const SERVER_ROOT = new URL(RUNTIME_ENDPOINT).origin;

/** A server answering each path from `answers` (keyed by path, `POST /api/show` keyed by the asked model) and 404 elsewhere. */
function localServer(answers: Readonly<Record<string, unknown>>, shows: Readonly<Record<string, unknown>> = {}): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path === "/api/show") {
      const asked: unknown = await request.json();
      const model = typeof asked === "object" && asked !== null && "model" in asked ? String(asked.model) : "";
      return Response.json(shows[model] ?? {}, { status: shows[model] === undefined ? 404 : 200 });
    }
    const answer = answers[path];
    return answer === undefined ? new Response("not found", { status: 404 }) : Response.json(answer);
  };
}

async function draftEntries(providerId: string, fetchImpl: typeof fetch): Promise<Extract<ModelListing, { listed: true }>["models"]> {
  await using root = await createRuntimeRoot({ providerFetch: fetchImpl });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId,
    baseUrl: SERVER_ROOT,
    signal: new AbortController().signal,
  });
  if (!listing.listed) {
    throw new Error(`the ${providerId} list did not answer: ${listing.reason}`);
  }
  return listing.models;
}

function chipFacts(
  models: Awaited<ReturnType<typeof draftEntries>>,
): readonly { readonly id: string; readonly input: readonly string[]; readonly params: readonly string[] }[] {
  return models.map((model) => ({ id: model.id, input: model.inputModalities, params: model.supportedParameters }));
}

const MODELS_PATH = "/v1/models";
/** The label every OpenAI-compatible list reads its rows under. */
const ENDPOINT_LIST_LABEL = "endpoint models";

test("a llama.cpp server whose template takes tools and whose projector sees images lists both", async () => {
  const props = {
    modalities: { vision: true },
    ["chat_template_caps"]: { ["supports_tools"]: true, ["supports_tool_calls"]: true },
    ["default_generation_settings"]: { ["n_ctx"]: 8192 },
    ["build_info"]: "b5000-abc",
  };
  const models = await draftEntries("llama-cpp", localServer({ [MODELS_PATH]: { data: [{ id: "local/seer" }] }, "/props": props }));
  expect(chipFacts(models)).toEqual([{ id: "local/seer", input: ["text", "image"], params: [TOOLS_PARAMETER] }]);
});

test("a llama.cpp server whose template takes no tools lists text input and no tool support", async () => {
  const props = { modalities: { vision: false }, ["chat_template_caps"]: { ["supports_tools"]: false }, ["build_info"]: "b5000-abc" };
  const models = await draftEntries("llama-cpp", localServer({ [MODELS_PATH]: { data: [{ id: "local/plain" }] }, "/props": props }));
  expect(chipFacts(models)).toEqual([{ id: "local/plain", input: ["text"], params: [] }]);
});

test("a KoboldCpp server states image input and leaves tools unstated", async () => {
  const models = await draftEntries(
    "koboldcpp",
    localServer({
      [MODELS_PATH]: { data: [{ id: "koboldcpp/seer" }] },
      "/api/extra/version": { version: "1.95", vision: true, llm: true },
      "/props": { ["n_ctx"]: 8192 },
    }),
  );
  expect(chipFacts(models)).toEqual([{ id: "koboldcpp/seer", input: ["text", "image"], params: [] }]);
});

test("an Ollama server states each model's own tools and vision", async () => {
  const models = await draftEntries(
    "ollama",
    localServer(
      { [MODELS_PATH]: { data: [{ id: "seer:latest" }, { id: "plain:latest" }] }, "/api/version": { version: "0.16.0" }, "/api/ps": { models: [] } },
      { "seer:latest": { capabilities: ["completion", "tools", "vision"] }, "plain:latest": { capabilities: ["completion"] } },
    ),
  );
  expect(chipFacts(models)).toEqual([
    { id: "seer:latest", input: ["text", "image"], params: [TOOLS_PARAMETER] },
    { id: "plain:latest", input: ["text"], params: [] },
  ]);
});

test("a server with no model-info reader lists bare entries", async () => {
  const models = await draftEntries(VLLM_PROVIDER_ID, localServer({ [MODELS_PATH]: { data: [{ id: "served/model", ["max_model_len"]: 8192 }] } }));
  expect(chipFacts(models)).toEqual([{ id: "served/model", input: [], params: [] }]);
});

const LOG_SCAN_LIMIT = 200;

/** The draft list of a provider and everything the catalog logged at warn while reading it. */
async function listedWithWarnings(providerId: string, server: typeof fetch): Promise<{ readonly listing: ModelListing; readonly log: string }> {
  await using root = await createRuntimeRoot({ providerFetch: server, logLevel: "warn" });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId,
    baseUrl: SERVER_ROOT,
    signal: new AbortController().signal,
  });
  return { listing, log: root.observability.logLines(LOG_SCAN_LIMIT).join("\n") };
}

function windowsOf(listing: ModelListing): unknown {
  return listing.listed ? listing.models.map((model) => [model.id, model.contextLength]) : listing;
}

test("a listed window that is not a positive whole number lists its row with the window assumed, named on the warn line", async () => {
  const { listing, log } = await listedWithWarnings(
    VLLM_PROVIDER_ID,
    localServer({
      [MODELS_PATH]: {
        data: [
          { id: "served/zero", ["max_model_len"]: 0 },
          { id: "served/fraction", ["context_length"]: 4096.5 },
          { id: "served/unsafe", ["max_model_len"]: Number.MAX_SAFE_INTEGER + 2 },
          { id: "served/model", ["max_model_len"]: 8192 },
        ],
      },
    }),
  );
  // The control: the well-formed row keeps its window beside the three refused ones.
  expect(windowsOf(listing)).toEqual([
    ["served/zero", null],
    ["served/fraction", null],
    ["served/unsafe", null],
    ["served/model", 8192],
  ]);
  expect(log).toContain(refusedLimitsLine(ENDPOINT_LIST_LABEL, 3, "served/zero: max_model_len; served/fraction: context_length; served/unsafe: max_model_len"));
});

test("a list that names one id twice lists it once, with its first row", async () => {
  const { listing } = await listedWithWarnings(
    VLLM_PROVIDER_ID,
    localServer({
      [MODELS_PATH]: {
        data: [
          { id: "served/model", ["max_model_len"]: 8192 },
          { id: "served/other", ["max_model_len"]: 2048 },
          { id: "served/model", ["max_model_len"]: 4096 },
        ],
      },
    }),
  );
  expect(windowsOf(listing)).toEqual([
    ["served/model", 8192],
    ["served/other", 2048],
  ]);
});

test("a list whose data is not an array fails in one plain sentence, with no parser output", async () => {
  const { listing } = await listedWithWarnings(VLLM_PROVIDER_ID, localServer({ [MODELS_PATH]: { data: { id: "served/model" } } }));
  if (listing.listed) {
    throw new Error("a malformed list listed models");
  }
  expect(listing.reason).toMatch(/not a model list/u);
  // The zod issue list is JSON: brackets, braces and a line per issue. None of it reaches the reason.
  expect(listing.reason).not.toMatch(/[[\]{}\n]/u);
});

test("an Ollama model pinning num_ctx 0 is read as unpinned and named on the warn line, and a real pin still reads", async () => {
  const { listing, log } = await listedWithWarnings(
    "ollama",
    localServer(
      { [MODELS_PATH]: { data: [{ id: "zero:latest" }, { id: "pinned:latest" }] }, "/api/version": { version: "0.16.0" }, "/api/ps": { models: [] } },
      {
        "zero:latest": { capabilities: ["completion"], parameters: "num_ctx 0" },
        "pinned:latest": { capabilities: ["completion"], parameters: "num_ctx 4096" },
      },
    ),
  );
  expect(windowsOf(listing)).toEqual([
    ["zero:latest", null],
    ["pinned:latest", 4096],
  ]);
  expect(log).toContain(unpinnedWindowLine("zero:latest"));
  // The control: the real pin is not named.
  expect(log).not.toContain(unpinnedWindowLine("pinned:latest"));
});

test("a listed row with a blank id is skipped by position, and the models beside it still list", async () => {
  const { listing, log } = await listedWithWarnings(
    VLLM_PROVIDER_ID,
    localServer({
      [MODELS_PATH]: {
        data: [
          { id: "  ", ["max_model_len"]: 4096 },
          { id: "served/model", ["max_model_len"]: 8192 },
        ],
      },
    }),
  );
  expect(windowsOf(listing)).toEqual([["served/model", 8192]]);
  expect(log).toContain(skippedRowsLine(ENDPOINT_LIST_LABEL, 1, 2, "row 1: id: the id is blank"));
});
