// @subject packages/inference/src/plan/tokens.ts
// The token-count planner per route: a route that states a tokenize endpoint and has a server measures there, in that
// server's own spelling; any other route takes the labelled estimate and names every cause it cannot measure. The
// door's counter and the explain view read the same plan. Connections are resolved by production from stored rows, and
// only the server's HTTP edge is scripted.
import { CUSTOM_OPENAI_PROVIDER_ID, modelIdSchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { z } from "zod";
import { planTokenCount } from "#inference/plan/tokens.ts";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const BOX = "http://box.local:8000/v1";
const MODEL = "acme/local-27b";
const AGENT_MODEL = "claude-sonnet-5-5";
/** Four space-led words: the toy tokenizer counts four, the estimate ceil(19 / 4) = 5. */
const PASSAGE = "her spine went cold";
const MEASURED = "endpoint" satisfies TokenCountMechanism;
const ESTIMATED = "quad-chars" satisfies TokenCountMechanism;

const textOf = z.union([z.object({ content: z.string() }), z.object({ prompt: z.string() })]);

/** One toy id per word, in each server's own reply shape; `asked` records each tokenize path. */
function box(asked: string[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (request.method === "GET") {
      return Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] });
    }
    asked.push(pathname);
    const body = textOf.parse(await request.json());
    const ids = ("content" in body ? body.content : body.prompt).split(" ").map((_word, at) => at + 1);
    if (pathname.endsWith("/api/extra/tokenize")) {
      return Response.json({ ids });
    }
    return "content" in body ? Response.json({ tokens: ids.map((id) => ({ id, piece: "w" })) }) : Response.json({ tokens: ids });
  };
}

function local(
  root: ServerTestHarness,
  providerId: typeof VLLM_PROVIDER_ID | "llama-cpp" | "koboldcpp" | typeof CUSTOM_OPENAI_PROVIDER_ID,
): Promise<Resolved<"chat">> {
  return wireConnection(root, { task: "chat", providerId, model: MODEL, baseUrl: BOX });
}

async function explained(root: ServerTestHarness, connection: Resolved<"chat">): Promise<TokenCountMechanism> {
  const principal = await root.principalFor(root.ownerId);
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.connectionId,
    task: "chat",
    signal: new AbortController().signal,
  });
  return explanation.countMechanism;
}

test.for([
  { providerId: VLLM_PROVIDER_ID, api: "vllm", path: "/tokenize" },
  { providerId: "llama-cpp", api: "llama-cpp", path: "/tokenize" },
  { providerId: "koboldcpp", api: "koboldcpp", path: "/api/extra/tokenize" },
] as const)("a $providerId route measures at its server's $path, and every count and the explain view say so", async ({ providerId, api, path }) => {
  const asked: string[] = [];
  await using root = await createRuntimeRoot({ providerFetch: box(asked) });
  const connection = await local(root, providerId);

  expect(planTokenCount(connection)).toEqual({ mechanism: MEASURED, endpoint: { api, serverUrl: BOX, model: MODEL } });
  const counter = root.app.runtime.catalogs.passageCounter(connection, "turn");
  expect(counter.mechanism).toBe(MEASURED);
  expect(await counter.count(PASSAGE, new AbortController().signal)).toEqual({ tokens: 4 });
  expect(asked).toEqual([path]);
  expect(await explained(root, connection)).toBe(MEASURED);
});

test("a compatible route with no tokenize endpoint takes the labelled estimate, names why, and dials nothing", async () => {
  const asked: string[] = [];
  await using root = await createRuntimeRoot({ providerFetch: box(asked) });
  const connection = await local(root, CUSTOM_OPENAI_PROVIDER_ID);

  expect(planTokenCount(connection)).toEqual({ mechanism: ESTIMATED, unmeasured: ["no-tokenize-endpoint"] });
  const counter = root.app.runtime.catalogs.passageCounter(connection, "turn");
  expect(counter.mechanism).toBe(ESTIMATED);
  expect(await counter.count(PASSAGE, new AbortController().signal)).toEqual({ tokens: 5 });
  expect(asked).toEqual([]);
  expect(await explained(root, connection)).toBe(ESTIMATED);
});

test("an in-process route names both causes: no tokenize endpoint, and no server to ask", async () => {
  await using root = await createRuntimeRoot({ providerFetch: box([]) });
  const connection = await wireConnection(root, { task: "chat", providerId: "claude-sub", model: AGENT_MODEL, api: "agent-sdk" });

  expect(planTokenCount(connection)).toEqual({ mechanism: ESTIMATED, unmeasured: ["no-tokenize-endpoint", "no-server-url"] });
  expect(root.app.runtime.catalogs.passageCounter(connection, "turn").mechanism).toBe(ESTIMATED);
});

test("a stated tokenize endpoint with no server to ask still takes the estimate, naming only the missing server", () => {
  // The in-process wires state no tokenize endpoint, so no stored row reaches this pair; the plan still answers it
  // by its rule rather than calling the route measurable.
  expect(planTokenCount({ features: { tokenizeApi: "vllm" }, baseUrl: null, modelServerUrl: undefined, model: modelIdSchema.parse(MODEL) })).toEqual({
    mechanism: ESTIMATED,
    unmeasured: ["no-server-url"],
  });
});
