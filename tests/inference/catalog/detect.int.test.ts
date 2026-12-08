import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { endpointDetectKey } from "#inference/contract/catalog-keys.ts";
import { createServerHarness } from "../roles/runtime.fixtures.ts";

const BASE_URL = "http://8.8.8.8:9999/v1";
const DETECT_SNAPSHOT_KEY = endpointDetectKey(BASE_URL);
const MODELS_PATH = "/v1/models";

const NOT_A_MODEL_LIST = (): Response => new Response("<html>not a model list</html>", { status: 200 });

/** A 200 whose body dies mid-read, the way a socket reset or the shared read deadline ends a slow server. */
function bodyThatDies(): Response {
  const body = new ReadableStream<Uint8Array>({
    pull(controller): void {
      controller.error(new Error("socket reset while reading the body"));
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
}

/** Resolve one detecting custom row against a server whose `/v1/models` answers `modelsReply`; every other probe 404s. */
async function detectSnapshotAfterResolve(modelsReply: () => Response): Promise<unknown> {
  await using root = await createServerHarness({
    providerFetch: (input) => {
      const url = input instanceof Request ? input.url : String(input);
      return Promise.resolve(url.endsWith(MODELS_PATH) ? modelsReply() : new Response(null, { status: 404 }));
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: BASE_URL,
    model: "owned-model",
    declared: { kind: "generation", generation: makeGenerationCapability() },
  });
  await root.services.connection.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: row.id });
  return (await root.services.settings.getGlobalSetting(DETECT_SNAPSHOT_KEY))?.value ?? null;
}

test("a detection probe whose body read fails is not persisted as 'no known server'", async () => {
  expect(await detectSnapshotAfterResolve(bodyThatDies)).toBeNull();
  // The control: the same row against a server that answers writes its snapshot, so the absence above is the failed read
  // and not a resolve that never reaches the detection write.
  expect(await detectSnapshotAfterResolve(NOT_A_MODEL_LIST)).not.toBeNull();
});

test("a server that answers every probe and matches none is persisted as 'no known server'", async () => {
  const snapshot = await detectSnapshotAfterResolve(NOT_A_MODEL_LIST);
  expect(JSON.parse(String(snapshot))).toMatchObject({ value: { server: null } });
});
