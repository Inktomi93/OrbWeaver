// @subject packages/inference/src/backends/openai-compat/reachability.ts
// The sleep check reads the sleeping state under the key the row's declared pair names. A row that declares none reads
// vLLM's `is_sleeping` and no other key, so a body another server speaks under a different key is never read as asleep
// on the strength of vLLM's spelling. A server read asleep is woken once and the task then runs.

import type { DeclaredCapability } from "@orb/contracts/inference";
import { DEFAULT_SLEEPING_KEY, declaredCapabilitySchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const ENGINE_ROOT = "http://8.8.8.8:9999";
const RERANK_PATH = "/rerank";
const CHECK_PATH = "/status";
const WAKE_PATH = "/wake";
const DECLARED_KEY = "engine_asleep";

function rerankRow(sleepingKey: string | undefined): DeclaredCapability {
  return declaredCapabilitySchema.parse({
    kind: "rerank",
    rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false },
    server: {
      detectServer: false,
      sleep: { isSleepingPath: CHECK_PATH, wakePath: WAKE_PATH, ...(sleepingKey === undefined ? {} : { sleepingKey }) },
    },
  });
}

/** The paths a rerank touched when the sleep check answers `first` once and `{}` after: the task ran, and a wake was sent when one was needed. */
async function pathsSeenWhenCheckAnswers(first: Readonly<Record<string, unknown>>, sleepingKey: string | undefined): Promise<readonly string[]> {
  const seen: string[] = [];
  let checks = 0;
  await using root = await createRuntimeRoot({
    providerFetch: (input, init): Promise<Response> => {
      const { pathname } = new URL(new Request(input, init).url);
      seen.push(pathname);
      if (pathname === CHECK_PATH) {
        checks += 1;
        return Promise.resolve(Response.json(checks === 1 ? first : {}));
      }
      if (pathname.endsWith("/models")) {
        return Promise.resolve(Response.json({ object: "list", data: [{ id: "vendor/reranker", object: "model" }] }));
      }
      return Promise.resolve(Response.json({ results: [{ index: 0, ["relevance_score"]: 0.5 }] }));
    },
  });
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: VLLM_PROVIDER_ID,
    model: "vendor/reranker",
    baseUrl: ENGINE_ROOT,
    key: RUNTIME_KEY,
    declared: rerankRow(sleepingKey),
  });
  await root.app.runtime.executor.rerank({
    signal: new AbortController().signal,
    connection,
    query: "control",
    documents: [{ id: "document", text: "control" }],
  });
  return seen;
}

test("a pair that declares a sleeping key reads the reply under that key and wakes the server", async () => {
  const seen = await pathsSeenWhenCheckAnswers({ [DECLARED_KEY]: true }, DECLARED_KEY);
  expect(seen).toContain(WAKE_PATH);
  expect(seen.at(-1)).toBe(RERANK_PATH);
});

test("a declared key is the only key read: vLLM's own spellings beside it read awake, and the task runs with no wake", async () => {
  expect(await pathsSeenWhenCheckAnswers({ [DEFAULT_SLEEPING_KEY]: true, sleeping: true }, DECLARED_KEY)).toStrictEqual([CHECK_PATH, RERANK_PATH]);
});

test("a pair that declares no key reads vLLM's `is_sleeping` and no other key", async () => {
  expect(await pathsSeenWhenCheckAnswers({ [DEFAULT_SLEEPING_KEY]: true }, undefined)).toContain(WAKE_PATH);
  expect(await pathsSeenWhenCheckAnswers({ sleeping: true }, undefined)).toStrictEqual([CHECK_PATH, RERANK_PATH]);
});
