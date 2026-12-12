// @subject packages/inference/src/backends/openai-compat/reachability.ts
// The model-list read that says a server is up or down carries the connection's key, so its answer holds for that key
// alone: a refused key never marks the server down for a connection whose key the server takes, and a taken key never
// hides a refused one.
import type { DeclaredCapability } from "@orb/contracts/inference";
import { declaredCapabilitySchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const BASE_URL = "http://box.local:8080/v1";
const MODEL = "vendor/reranker";
const TAKEN_KEY = "taken-endpoint-key";
const REFUSED_KEY = "refused-endpoint-key";

const RERANK_ROW: DeclaredCapability = declaredCapabilitySchema.parse({
  kind: "rerank",
  rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false },
  server: { detectServer: false },
});

test("a key the server refuses reads unreachable for its own connection only, beside a key it takes on the same server", async () => {
  await using root = await createRuntimeRoot({
    providerFetch: (input, init): Promise<Response> => {
      const request = new Request(input, init);
      return Promise.resolve(
        request.headers.get("authorization") === `Bearer ${TAKEN_KEY}`
          ? Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] })
          : new Response("unauthorized", { status: HTTP_STATUS.unauthorized }),
      );
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const connectionWith = (key: string): ReturnType<typeof wireConnection<"rerank">> =>
    wireConnection(root, { task: "rerank", providerId: VLLM_PROVIDER_ID, model: MODEL, baseUrl: BASE_URL, key, declared: RERANK_ROW });
  const refused = await connectionWith(REFUSED_KEY);
  const taken = await connectionWith(TAKEN_KEY);
  const verdict = async (connectionId: typeof taken.connectionId): Promise<unknown> =>
    await root.app.runtime.availability({ signal, principal, task: "rerank", connectionId, reach: "held" });

  expect(await verdict(refused.connectionId)).toEqual({ available: false, cause: "endpoint-unreachable" });
  expect(await verdict(taken.connectionId)).toEqual({ available: true });
  expect(await verdict(refused.connectionId)).toEqual({ available: false, cause: "endpoint-unreachable" });
});
