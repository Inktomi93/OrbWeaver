// @subject packages/inference/src/backends/openai-compat/rerank.ts
// @subject packages/inference/src/backends/openai-compat/reachability.ts
// A row's declared rerank path and sleep pair ride the key, so a URL built from one never leaves the base URL's
// origin. The backends join each path to the server root as a string and check nothing more: the features parse is
// the guard, and a resolved feature set holds only paths it minted (`tests/contracts/inference/declared-path.test-d.ts`).
// So every path here enters through the parse, the odd legal ones stay on the origin, and a host suffix never gets in.
import type { ProviderDefInput } from "@orb/contracts/inference";
import type { ProviderError } from "@orb/inference";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerHarnessOptions } from "@orb/testkit/node/composed";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

/** The authored flat spelling of a row: the arm of {@link ProviderDefInput} that names one wire. */
type ProviderDefFlatInput = Extract<ProviderDefInput, { readonly wire: unknown }>;

// A server root with no path and no port, where string concatenation lets `.host` extend the request's host.
const ENGINE_HOST = "box.local";
const ENGINE_ROOT = `http://${ENGINE_HOST}`;
const LOOPBACK = "127.0.0.1";
const OFF_ORIGIN = ".evil.example/collect";

interface Seen {
  readonly url: string;
  readonly authorization: string | null;
}

/** A vLLM-shaped server that answers every route and reports asleep until any wake POST lands, wherever it lands,
 *  behind a resolver that also resolves the other host, so a request that leaves the origin lands and is recorded. */
function engine(seen: Seen[], startsAsleep: boolean): ServerHarnessOptions {
  let asleep = startsAsleep;
  return {
    providerFetch: (input, init): Promise<Response> => {
      const request = new Request(input, init);
      seen.push({ url: request.url, authorization: request.headers.get("authorization") });
      const { pathname } = new URL(request.url);
      if (pathname.endsWith("/is_sleeping")) {
        return Promise.resolve(Response.json({ ["is_sleeping"]: asleep }));
      }
      if (pathname.endsWith("/models")) {
        return Promise.resolve(Response.json({ object: "list", data: [{ id: "vendor/reranker", object: "model" }] }));
      }
      if (!pathname.endsWith("/rerank")) {
        asleep = false;
        return Promise.resolve(Response.json({}));
      }
      return Promise.resolve(Response.json({ results: [{ index: 0, ["relevance_score"]: 0.5 }] }));
    },
    networkExecution: { resolver: (hostname) => Promise.resolve([hostname === ENGINE_HOST ? LOOPBACK : PUBLIC_PEER_ADDRESS]) },
  };
}

function offOrigin(seen: readonly Seen[]): Seen[] {
  return seen.filter((request) => new URL(request.url).origin !== ENGINE_ROOT);
}

async function rerankWith(seen: Seen[], asleep: boolean, declaredFeatures: ProviderDefFlatInput["features"]): Promise<ProviderError | null> {
  await using root = await createRuntimeRoot(engine(seen, asleep));
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: "vllm",
    model: "vendor/reranker",
    baseUrl: ENGINE_ROOT,
    key: RUNTIME_KEY,
    capability: { kind: "rerank", rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false } },
    declaredFeatures,
  });
  const settled = await settledProviderError(() =>
    root.app.runtime.executor.rerank({
      signal: new AbortController().signal,
      connection,
      query: "control",
      documents: [{ id: "document", text: "control" }],
    }),
  );
  return settled.error;
}

const ASLEEP_PATH = "/is_sleeping";
const WAKE_PATH = "/wake_up";
// Legal path characters a joined string could misread as an authority: a colon, a dot run, sub-delimiters.
const ODD = "/:evil.example";

const ADMITTED = [
  { name: "a rerank path", asleep: false, features: { rerankPath: `${ODD}/rerank` } },
  { name: "a sleep check path", asleep: false, features: { rerankPath: "/rerank", sleep: { isSleepingPath: `${ODD}/is_sleeping`, wakePath: WAKE_PATH } } },
  { name: "a wake path", asleep: true, features: { rerankPath: "/rerank", sleep: { isSleepingPath: ASLEEP_PATH, wakePath: `/...;x=1${ODD}` } } },
] as const;

test.for(ADMITTED)("$name the parse admits, however odd, sends the key to the base URL's origin only", async ({ asleep, features }) => {
  const seen: Seen[] = [];
  expect(await rerankWith(seen, asleep, features)).toBeNull();
  expect(seen.length).toBeGreaterThan(0);
  expect(offOrigin(seen)).toEqual([]);
});

const HOST_SUFFIXES = [
  { name: "a rerank path", features: { rerankPath: OFF_ORIGIN } },
  { name: "a sleep check path", features: { rerankPath: "/rerank", sleep: { isSleepingPath: OFF_ORIGIN, wakePath: WAKE_PATH } } },
  { name: "a wake path", features: { rerankPath: "/rerank", sleep: { isSleepingPath: ASLEEP_PATH, wakePath: OFF_ORIGIN } } },
] as const;

test.for(HOST_SUFFIXES)("$name that a joined string would read as the host's suffix never reaches the runtime", async ({ features }) => {
  const seen: Seen[] = [];
  await expect(rerankWith(seen, true, features)).rejects.toThrow(/plain path/u);
  expect(seen).toEqual([]);
});

test("the row's own plain paths send the rerank and the sleep check to the base URL's origin", async () => {
  const seen: Seen[] = [];
  const error = await rerankWith(seen, false, { rerankPath: "/rerank", sleep: { isSleepingPath: ASLEEP_PATH, wakePath: WAKE_PATH } });
  expect(error).toBeNull();
  expect(seen.map((request) => request.url)).toEqual([`${ENGINE_ROOT}${ASLEEP_PATH}`, `${ENGINE_ROOT}/rerank`]);
  expect(seen.map((request) => request.authorization)).toEqual([`Bearer ${RUNTIME_KEY}`, `Bearer ${RUNTIME_KEY}`]);
});
