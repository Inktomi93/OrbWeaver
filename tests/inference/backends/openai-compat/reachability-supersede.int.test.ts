// @subject packages/inference/src/backends/openai-compat/reachability.ts
// A held reachability verdict is never one a later event superseded. A probe that started before a wake and answers
// after it cannot write its pre-wake verdict over the wake's own; and a connection whose key was replaced holds no entry
// under the old key, so turning the key back reads the server again instead of serving the old key's verdict.
import { declaredCapabilitySchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const ENGINE_ROOT = "http://box.local:8080";
const MODEL = "vendor/reranker";
const ASLEEP_PATH = "/is_sleeping";
const WAKE_PATH = "/wake_up";
const FIRST_KEY = "first-endpoint-key";
const SECOND_KEY = "second-endpoint-key";

const RERANK_ROW = declaredCapabilitySchema.parse({
  kind: "rerank",
  rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false },
  server: { detectServer: false, sleep: { isSleepingPath: ASLEEP_PATH, wakePath: WAKE_PATH } },
});

const MODEL_LIST = { object: "list", data: [{ id: MODEL, object: "model" }] };

test("a probe that answers after a wake leaves the wake's verdict held, never its own pre-wake one", async () => {
  let asleep = false;
  // The first model-list read is held until the case releases it, and then answers as the server did before the wake.
  const heldList = Promise.withResolvers<Response>();
  let listReads = 0;
  await using root = await createRuntimeRoot({
    providerFetch: (input, init): Promise<Response> => {
      const { pathname } = new URL(new Request(input, init).url);
      if (pathname.endsWith(ASLEEP_PATH)) {
        return Promise.resolve(Response.json({ ["is_sleeping"]: asleep }));
      }
      if (pathname.endsWith(WAKE_PATH)) {
        asleep = false;
        return Promise.resolve(new Response(null, { status: HTTP_STATUS.ok }));
      }
      if (pathname.endsWith("/models")) {
        listReads += 1;
        return listReads === 1 ? heldList.promise : Promise.resolve(Response.json(MODEL_LIST));
      }
      return Promise.resolve(Response.json({ results: [{ index: 0, ["relevance_score"]: 0.5 }] }));
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const connection = await wireConnection(root, { task: "rerank", providerId: VLLM_PROVIDER_ID, model: MODEL, baseUrl: ENGINE_ROOT, declared: RERANK_ROW });
  const verdict = (): Promise<unknown> =>
    root.app.runtime.availability({ signal, principal, task: "rerank", connectionId: connection.connectionId, reach: "held" });

  const before = verdict();
  await expect.poll(() => listReads).toBe(1);
  // The server falls asleep while that read is out; a task wakes it, and the wake's poll reads it up.
  asleep = true;
  await root.app.runtime.executor.rerank({ signal, connection, query: "q", documents: [{ id: "doc", text: "a document" }] });
  expect(listReads).toBe(2);
  heldList.resolve(new Response("starting", { status: HTTP_STATUS.serviceUnavailable }));
  expect(await before).toEqual({ available: false, cause: "endpoint-unreachable" });

  expect(await verdict()).toEqual({ available: true });
  expect(listReads, "the wake's verdict is served from the cache").toBe(2);
});

test("a connection whose key was replaced holds no verdict under its old key", async () => {
  const keysRead: (string | null)[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname.endsWith("/models")) {
        keysRead.push(request.headers.get("authorization"));
      }
      return Promise.resolve(Response.json(MODEL_LIST));
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: VLLM_PROVIDER_ID,
    model: MODEL,
    baseUrl: ENGINE_ROOT,
    key: FIRST_KEY,
    declared: declaredCapabilitySchema.parse({ ...RERANK_ROW, server: { detectServer: false } }),
  });
  const [credential] = await root.services.credentials.list({ principal });
  if (credential === undefined) {
    throw new Error("the connection's key was not saved");
  }
  const verdict = (): Promise<unknown> =>
    root.app.runtime.availability({ signal, principal, task: "rerank", connectionId: connection.connectionId, reach: "held" });
  const replaceKey = (key: string): Promise<unknown> => root.services.credentials.replace({ principal, credentialId: credential.id, key });

  expect(await verdict()).toEqual({ available: true });
  // The control: a second read under the same key is the cache's.
  expect(await verdict()).toEqual({ available: true });
  await replaceKey(SECOND_KEY);
  expect(await verdict()).toEqual({ available: true });
  await replaceKey(FIRST_KEY);
  expect(await verdict()).toEqual({ available: true });

  expect(keysRead).toEqual([`Bearer ${FIRST_KEY}`, `Bearer ${SECOND_KEY}`, `Bearer ${FIRST_KEY}`]);
});
