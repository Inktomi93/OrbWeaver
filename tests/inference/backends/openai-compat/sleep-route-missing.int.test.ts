// @subject packages/inference/src/backends/openai-compat/reachability.ts
// A vLLM row's sleep pair is optional evidence: most servers run without sleep mode, and a proxy in front of one (Go's
// mux in llama-swap) answers the route with a plain 404. A sleep read that does not answer reads awake, so the task
// runs at once: no wake POST, no poll, and nothing else dialled that could start a model.

import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerHarnessOptions } from "@orb/testkit/node/composed";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const ENGINE_ROOT = "http://8.8.8.8:9999";
const RERANK_PATH = "/rerank";

const SLEEP_ANSWERS = [
  // Go's `http.NotFound`, as llama-swap answers any route it does not register.
  { name: "a 404", answer: (): Response => new Response("404 page not found\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } }) },
  { name: "a 503", answer: (): Response => new Response("upstream is down", { status: 503 }) },
] as const;

interface Run {
  readonly error: ProviderError | null;
  readonly sleepPath: string | undefined;
  readonly seen: readonly string[];
}

async function rerankWhenSleepRouteAnswers(answer: () => Response): Promise<Run> {
  const seen: string[] = [];
  let sleepPath: string | undefined;
  const options: ServerHarnessOptions = {
    providerFetch: (input, init): Promise<Response> => {
      const { pathname } = new URL(new Request(input, init).url);
      seen.push(pathname);
      if (pathname === sleepPath) {
        return Promise.resolve(answer());
      }
      return Promise.resolve(
        pathname === RERANK_PATH ? Response.json({ results: [{ index: 0, ["relevance_score"]: 0.5 }] }) : new Response(null, { status: 404 }),
      );
    },
  };
  await using root = await createRuntimeRoot(options);
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: VLLM_PROVIDER_ID,
    model: "vendor/reranker",
    baseUrl: ENGINE_ROOT,
    key: RUNTIME_KEY,
    declared: { kind: "rerank", rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false } },
  });
  sleepPath = connection.features.sleep?.isSleepingPath;
  const settled = await settledProviderError(() =>
    root.app.runtime.executor.rerank({
      signal: new AbortController().signal,
      connection,
      query: "control",
      documents: [{ id: "document", text: "control" }],
    }),
  );
  return { error: settled.error, sleepPath, seen };
}

test.for(SLEEP_ANSWERS)("a sleep route that answers $name reads awake, so the task runs with no wake", async ({ answer }) => {
  const { error, sleepPath, seen } = await rerankWhenSleepRouteAnswers(answer);

  // Positive control: the vLLM row names a sleep route, and the task asked it before sending.
  expect(sleepPath).toBeDefined();
  expect(error).toBeNull();
  expect(seen).toStrictEqual([sleepPath, RERANK_PATH]);
});
