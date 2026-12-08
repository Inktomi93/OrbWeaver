// @subject packages/inference/src/backends/http/error-classify.ts
// A refusal carries the service's own words on every task and every status, as a chat refusal does. LiteRouter sends its
// refusal as a bare-string `error`, which the SDK's error schema does not read, so a failure built from the SDK's message
// alone shows only the status text. The words come from the parsed body, scrubbed of the key the request carried.
import type { Capability } from "@orb/contracts/inference";
import { GENERATION_FLOOR, LITEROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { ProviderError } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const PROVIDER = LITEROUTER_PROVIDER_ID;
const MODEL = "vendor/model";
const REFUSED_STATUSES = [HTTP_STATUS.badRequest, HTTP_STATUS.notFound, HTTP_STATUS.unprocessableContent];
const WORDS = "[LiteRouter] The prompt was flagged by the safety filter";
// The service echoes the key it was sent; the failure must not.
const ECHOED = `${WORDS} (key ${RUNTIME_KEY})`;

const IMAGE_CAPABILITY: Capability = generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } });

/** Every list read answers the one model; every task request answers `status` with a bare-string `error`. */
function refusing(status: number): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    return Promise.resolve(
      request.method === "GET" ? Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] }) : Response.json({ error: ECHOED }, { status }),
    );
  };
}

async function failureOf(call: () => Promise<unknown>): Promise<ProviderError> {
  const outcome = await call().then(
    (): unknown => new Error("the request was expected to fail"),
    (error: unknown): unknown => error,
  );
  if (!(outcome instanceof ProviderError)) {
    throw outcome;
  }
  return outcome;
}

async function imageFailure(root: ServerTestHarness): Promise<ProviderError> {
  const connection = await wireConnection(root, { task: "generateImage", providerId: PROVIDER, model: MODEL, capability: IMAGE_CAPABILITY, key: RUNTIME_KEY });
  return await failureOf(() =>
    root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a lake at dusk", size: { width: 512, height: 512 } }),
  );
}

async function chatFailure(root: ServerTestHarness): Promise<ProviderError> {
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: PROVIDER,
    model: MODEL,
    key: RUNTIME_KEY,
    capability: generationCapability({ reasoning: { mode: "none", enabled: false } }),
  });
  return await failureOf(() =>
    root.app.runtime.executor.runChatTurn({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      params: {},
      systemPrompt: { static: "Answer.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Say hi." }] }],
    }),
  );
}

test.for(REFUSED_STATUSES)("an image refused with %i shows the service's scrubbed words", async (status) => {
  await using root = await createRuntimeRoot({ providerFetch: refusing(status) });
  const failure = await imageFailure(root);
  expect(failure.apiErrorStatus).toBe(status);
  expect(failure.message).toContain(WORDS);
  expect(failure.message).not.toContain(RUNTIME_KEY);
});

test.for(REFUSED_STATUSES)("a chat turn refused with %i shows the same words", async (status) => {
  await using root = await createRuntimeRoot({ providerFetch: refusing(status) });
  const failure = await chatFailure(root);
  expect(failure.apiErrorStatus).toBe(status);
  expect(failure.message).toContain(WORDS);
  expect(failure.message).not.toContain(RUNTIME_KEY);
});
