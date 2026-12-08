// @subject packages/inference/src/roles/role-clients.ts
// An embed instruction sent to a model that is not instruction-aware is dropped before the wire, and the drop is
// logged by its warning code through the role client, the one path a worker's embed call takes. A model that is
// instruction-aware carries the instruction in the text it embeds and logs nothing.
import { VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { EMBED_INSTRUCTION_IGNORED } from "#inference/resolve/embed.ts";
import { EMBED_KNOB_DROPPED_LOG } from "#inference/roles/role-clients.ts";
import { createRuntimeRoot, wireConnection } from "./runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const INSTRUCTION = "Find the scene.";
const MEMORY = "a memory";

const EMBED_REPLY =
  '{"object":"list","model":"embedder","data":[{"object":"embedding","index":0,"embedding":[0.1,0.2,0.3]}],"usage":{"prompt_tokens":1,"total_tokens":1}}';

const MODEL_LIST = '{"object":"list","data":[{"id":"embedder","object":"model"}]}';

/** The endpoint's model list answers the catalog read; every other request is the embed call, whose body is recorded. */
function embedding(bodies: string[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "GET") {
      bodies.push(await request.text());
    }
    return new Response(request.method === "GET" ? MODEL_LIST : EMBED_REPLY, { headers: { "content-type": "application/json" } });
  };
}

interface Embedded {
  readonly dropped: readonly string[];
  readonly wire: readonly string[];
}

async function embedWith(instruction: string | undefined, instructionAware: boolean): Promise<Embedded> {
  const wire: string[] = [];
  await using root = await createRuntimeRoot({ providerFetch: embedding(wire), logLevel: "warn" });
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: VLLM_PROVIDER_ID,
    model: "embedder",
    baseUrl: LOCAL_URL,
    capability: { kind: "embedding", embedding: { dims: 3, maxInputTokens: 2048, mrl: false, input: ["text"], output: ["vector"], instructionAware } },
  });
  await root.services.connection.setBinding({ principal: await root.principalFor(root.ownerId), task: "embed", connectionId: connection.connectionId });
  const clients = await root.roleClientsFor(root.ownerId);
  await clients.embed(MEMORY, { signal: new AbortController().signal, ...(instruction !== undefined ? { instruction } : {}) });
  return { dropped: root.observability.logLines(200).filter((line) => line.includes(EMBED_KNOB_DROPPED_LOG)), wire };
}

test("an instruction a model cannot honour is logged by its warning code and the message, and never reaches the wire", async () => {
  const { dropped, wire } = await embedWith(INSTRUCTION, false);
  expect(dropped).toHaveLength(1);
  expect(dropped[0]).toContain(`"code":"${WARNING_CODE.samplingKnobDropped}"`);
  expect(dropped[0]).toContain(EMBED_INSTRUCTION_IGNORED);
  expect(wire).toHaveLength(1);
  expect(wire[0]).toContain(MEMORY);
  expect(wire[0]).not.toContain(INSTRUCTION);
});

test("an instruction an instruction-aware model honours rides the embedded text and logs no dropped knob", async () => {
  const { dropped, wire } = await embedWith(INSTRUCTION, true);
  expect(dropped).toEqual([]);
  expect(wire).toHaveLength(1);
  expect(wire[0]).toContain(`${INSTRUCTION} ${MEMORY}`);
});

test("an embed with no instruction logs no dropped knob", async () => {
  const { dropped, wire } = await embedWith(undefined, false);
  expect(dropped).toEqual([]);
  expect(wire).toHaveLength(1);
});
