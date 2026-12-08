// @subject packages/inference/src/backends/openai-compat/model.ts
// @subject packages/inference/src/backends/openai-compat/images.ts
// @subject packages/inference/src/backends/openai-compat/rerank.ts
// @subject packages/inference/src/backends/openai-compat/image-embed.ts
// The user's own body rides every request a connection sends (D311), the task POSTs no SDK model builds included: the
// router's `/images`, a rerank and an image embed. A user's `provider: { zdr: true }` reaches each body beside the
// built fields, the row's `includeBody` lands after it, and a belt-owned key stays ours and is told: on the image
// result's warnings, and on the log for a task whose result has no warnings channel.
import type { Capability } from "@orb/contracts/inference";
import { GENERATION_FLOOR, OPENROUTER_PROVIDER_ID, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import { FORBIDDEN_KEYS } from "@orb/kit/custom-parameters";
import type { JsonObject } from "@orb/kit/json";
import { jsonObjectSchema } from "@orb/kit/json";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { PROVIDER_TASK_WARNING_EVENT } from "#inference/backends/http/provider-log.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const jsonBody = z.record(z.string(), z.unknown());
const LOCAL_URL = "http://box.local:8080/v1";
const ROUTER_KEY = "router-key";
const PICTURE = "aGk=";
const ZDR = { zdr: true };
/** The user's body: the router's privacy routing, a key no table names, and a belt-owned key the wire keeps. */
const EXTRAS = { provider: ZDR, ["probe_field"]: "x", model: "someone-else" };

/** A server that records each POST body and answers `reply` to it; every GET (a model list, a sleep probe) is a list. */
function recordingServer(reply: () => Response): {
  readonly bodies: Record<string, unknown>[];
  readonly providerFetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
} {
  const bodies: Record<string, unknown>[] = [];
  return {
    bodies,
    providerFetch: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ object: "list", data: [], ["is_sleeping"]: false });
      }
      bodies.push(jsonBody.parse(await request.json()));
      return reply();
    },
  };
}

/** The `provider.task-warning` lines the log ring holds. */
function taskWarningLines(logs: readonly string[]): readonly string[] {
  return logs.filter((line) => line.includes(`"event":"${PROVIDER_TASK_WARNING_EVENT}"`));
}

test("the router's /images POST carries the user's body, and a belt-owned key stays ours with a warning", async () => {
  const server = recordingServer(() => Response.json({ data: [{ ["b64_json"]: PICTURE }], usage: { ["prompt_tokens"]: 1, ["completion_tokens"]: 1 } }));
  await using root = await createRuntimeRoot({ providerFetch: server.providerFetch });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: OPENROUTER_PROVIDER_ID,
    model: "vendor/painter",
    key: ROUTER_KEY,
    extras: EXTRAS,
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
    declaredFeatures: { images: "images-api" },
  });
  const result = await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a lake" });
  const [sent] = nonEmpty(server.bodies);
  expect(sent).toEqual({ model: "vendor/painter", prompt: "a lake", n: 1, provider: ZDR, ["probe_field"]: "x" });
  expect(result.warnings.filter((warning) => warning.code === WARNING_CODE.customParametersIgnored)).toMatchObject([{ key: "model" }]);
});

// A name every object already has is no request field: the user's body drops it at any depth and says so, and it never
// reaches a field the wire keeps through an inherited value.
const HIJACK = "hijack-model";

const authored = (text: string): JsonObject => jsonObjectSchema.parse(JSON.parse(text));
/** A body carrying `key` at the top, as a would-be prototype holding a hijacking model, and inside a nested field. */
const poisoned = (key: string, field: string): JsonObject =>
  authored(`{${JSON.stringify(key)}:{"model":"${HIJACK}"},"${field}":"x","nested":{${JSON.stringify(key)}:1,"kept":2}}`);

/** The ignored-key warnings of the image POST a connection sends with `extras` and the row's `includeBody`. */
async function sendImage(key: string, bodies: { readonly extras: JsonObject; readonly includeBody: JsonObject }): Promise<(string | undefined)[]> {
  const sentText: string[] = [];
  const providerFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ object: "list", data: [] });
    }
    sentText.push(await request.text());
    return Response.json({ data: [{ ["b64_json"]: PICTURE }], usage: { ["prompt_tokens"]: 1, ["completion_tokens"]: 1 } });
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: OPENROUTER_PROVIDER_ID,
    model: "vendor/painter",
    key: ROUTER_KEY,
    extras: bodies.extras,
    transport: { includeBody: bodies.includeBody },
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
    declaredFeatures: { images: "images-api" },
  });
  const result = await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a lake" });
  const [sent] = nonEmpty(sentText);
  // Positive control: the ordinary fields of both bodies ride.
  expect(jsonBody.parse(JSON.parse(sent))).toMatchObject({ model: "vendor/painter", ["probe_field"]: "x", nested: { kept: 2 }, ["endpoint_field"]: "x" });
  expect({ forbidden: sent.includes(JSON.stringify(key)), hijacked: sent.includes(HIJACK) }).toEqual({ forbidden: false, hijacked: false });
  return result.warnings.filter((warning) => warning.code === WARNING_CODE.customParametersIgnored).map((warning) => warning.key);
}

// Each field's case carries the key in that field alone, so a warning the other field would raise cannot stand in for it.
test.for(FORBIDDEN_KEYS)("a %s key in the user's extras is dropped with a warning at each place it sat", async (key) => {
  const ignored = await sendImage(key, { extras: poisoned(key, "probe_field"), includeBody: { ["endpoint_field"]: "x" } });
  expect(ignored).toEqual([key, `nested.${key}`]);
});

test.for(FORBIDDEN_KEYS)("a %s key in the row's includeBody is dropped with a warning at each place it sat", async (key) => {
  const ignored = await sendImage(key, { extras: { ["probe_field"]: "x" }, includeBody: poisoned(key, "endpoint_field") });
  expect(ignored).toEqual([key, `nested.${key}`]);
});

test("a rerank POST carries the user's body, and the belt-owned key it kept is logged once", async () => {
  const server = recordingServer(() => Response.json({ results: [{ index: 0, ["relevance_score"]: 0.5 }] }));
  await using root = await createRuntimeRoot({ logLevel: "warn", providerFetch: server.providerFetch });
  const capability: Capability = { kind: "rerank", rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false } };
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: OPENROUTER_PROVIDER_ID,
    model: "vendor/reranker",
    key: ROUTER_KEY,
    extras: EXTRAS,
    capability,
  });
  await root.app.runtime.executor.rerank({ signal: new AbortController().signal, connection, query: "lake", documents: [{ id: "a", text: "A lake." }] });
  const [sent] = nonEmpty(server.bodies);
  expect(sent).toEqual({ model: "vendor/reranker", query: "lake", documents: ["A lake."], provider: ZDR, ["probe_field"]: "x" });
  const logged = taskWarningLines(root.observability.logLines(1000));
  expect(logged).toHaveLength(1);
  expect(logged[0]).toContain(`"code":"${WARNING_CODE.customParametersIgnored}"`);
});

test("an image embed POST carries the user's body and then the row's includeBody", async () => {
  const server = recordingServer(() =>
    Response.json({ object: "list", model: "joint-embedder", data: [{ object: "embedding", index: 0, embedding: [0.6, 0.8] }] }),
  );
  await using root = await createRuntimeRoot({ providerFetch: server.providerFetch });
  const connection = await wireConnection(root, {
    task: "imageEmbed",
    providerId: VLLM_PROVIDER_ID,
    model: "joint-embedder",
    baseUrl: LOCAL_URL,
    extras: { priority: 3, ["probe_field"]: "x" },
    transport: { includeBody: { ["probe_field"]: "endpoint" } },
    capability: {
      kind: "embedding",
      embedding: { dims: 2, maxInputTokens: 2048, mrl: false, input: ["text", "image"], output: ["vector"], instructionAware: false },
    },
  });
  await root.app.runtime.executor.imageEmbed({ signal: new AbortController().signal, connection, input: { kind: "text", input: "a lake at dusk" } });
  const [sent] = nonEmpty(server.bodies);
  expect(sent).toMatchObject({ model: "joint-embedder", priority: 3, ["probe_field"]: "endpoint" });
  expect(Array.isArray(sent["messages"])).toBe(true);
});
