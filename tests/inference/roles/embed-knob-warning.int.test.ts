// @subject packages/inference/src/roles/role-clients.ts
// An embed instruction sent to a model that is not instruction-aware is dropped before the wire, and the drop is
// logged by its warning code through the role client, the one path a worker's embed call takes.
import { WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "./runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const DROPPED_LOG = "inference: embed knob dropped";

const EMBED_REPLY =
  '{"object":"list","model":"embedder","data":[{"object":"embedding","index":0,"embedding":[0.1,0.2,0.3]}],"usage":{"prompt_tokens":1,"total_tokens":1}}';

const MODEL_LIST = '{"object":"list","data":[{"id":"embedder","object":"model"}]}';

/** The endpoint's model list answers the catalog read; every other request is the embed call. */
const embedding =
  (): typeof fetch =>
  (input, init): Promise<Response> =>
    Promise.resolve(new Response(new Request(input, init).method === "GET" ? MODEL_LIST : EMBED_REPLY, { headers: { "content-type": "application/json" } }));

async function embedWith(instruction: string | undefined): Promise<readonly string[]> {
  await using root = await createRuntimeRoot({ providerFetch: embedding(), logLevel: "warn" });
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: "vllm",
    model: "embedder",
    baseUrl: LOCAL_URL,
    capability: { kind: "embedding", embedding: { dims: 3, maxInputTokens: 2048, mrl: false, input: ["text"], output: ["vector"], instructionAware: false } },
  });
  await root.services.connection.setBinding({ principal: await root.principalFor(root.ownerId), task: "embed", connectionId: connection.connectionId });
  const clients = await root.roleClientsFor(root.ownerId);
  await clients.embed("a memory", { signal: new AbortController().signal, ...(instruction !== undefined ? { instruction } : {}) });
  return root.observability.logLines(200).filter((line) => line.includes(DROPPED_LOG));
}

test("an instruction a model cannot honour is logged by its warning code and the message", async () => {
  const lines = await embedWith("Find the scene.");
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain(`"code":"${WARNING_CODE.samplingKnobDropped}"`);
  expect(lines[0]).toContain("embed instruction ignored");
});

test("an embed with no instruction logs no dropped knob", async () => {
  expect(await embedWith(undefined)).toEqual([]);
});
