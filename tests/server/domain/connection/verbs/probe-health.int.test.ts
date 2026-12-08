// @subject packages/inference/src/backends/openai-compat/diagnostics.ts
// @subject packages/inference/src/backends/wire/model-listing.ts
// A probe reads `unreachable` only when the engine did not answer. A failure of our own request is no verdict. One probe
// judges the key on every wire, so a Google key check carries the status a server answered and reads our own broken
// request as no verdict, as the openai-compatible check does.
import { createServer } from "node:net";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { makeGenerationCapability, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";

/** A loopback port nothing listens on: the real fetch against it fails with the transport's own refusal. */
async function refusedPort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const address = listener.address();
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  if (address === null || typeof address === "string") {
    throw new Error("the probe listener has no TCP address");
  }
  return address.port;
}

async function probeAt(root: ServerTestHarness, baseUrl: string): ReturnType<ServerTestHarness["services"]["connection"]["probe"]> {
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl,
    model: "probed-model",
    declared: { kind: "generation", server: { detectServer: false }, generation: makeGenerationCapability() },
  });
  return await root.services.connection.probe({ signal: new AbortController().signal, principal, connectionId: row.id });
}

test("a refused connection reads unreachable, with no HTTP status", async () => {
  await using root = await createServerHarness({ providerFetch: fetch });
  const health = await probeAt(root, `http://127.0.0.1:${String(await refusedPort())}/v1`);
  expect(health).toMatchObject({ status: "unreachable" });
  expect(health).not.toHaveProperty("httpStatus");
});

test("an engine that answers with a client error reads unreachable, carrying the status it answered", async () => {
  await using root = await createServerHarness({ providerFetch: () => Promise.resolve(new Response("{}", { status: HTTP_STATUS.notFound })) });
  expect(await probeAt(root, "http://127.0.0.1:9999/v1")).toMatchObject({ status: "unreachable", httpStatus: HTTP_STATUS.notFound });
});

test("a failure of our own request reads unchecked, never unreachable", async () => {
  await using root = await createServerHarness({
    providerFetch: () => Promise.reject(new TypeError("a product bug in the request builder")),
  });
  expect(await probeAt(root, "http://127.0.0.1:9999/v1")).toMatchObject({ status: "unchecked" });
});

/** A Google key check on a saved key, whose dial answers by `answer`. */
async function probeGoogle(answer: typeof fetch): ReturnType<ServerTestHarness["services"]["connection"]["probe"]> {
  await using root = await createServerHarness({
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    startJobs: false,
    providerFetch: answer,
  });
  const principal = await root.principalFor(root.ownerId);
  const key = await root.services.credentials.add({ principal, provider: "google", key: "probe-health-google-key" });
  const row = await root.services.connection.create({
    principal,
    providerId: "google",
    credentialId: key.id,
    baseUrl: null,
    model: "gemini-embedding-2",
    declared: { kind: "embedding", embedding: { dims: 3 }, server: { detectServer: false } },
  });
  return await root.services.connection.probe({ signal: new AbortController().signal, principal, connectionId: row.id });
}

test("a Google key check answered with a client error reads unreachable, carrying the status it answered", async () => {
  expect(await probeGoogle(() => Promise.resolve(Response.json({}, { status: HTTP_STATUS.notFound })))).toMatchObject({
    status: "unreachable",
    httpStatus: HTTP_STATUS.notFound,
  });
});

test("a failure of our own Google request reads unchecked, never unreachable", async () => {
  expect(await probeGoogle(() => Promise.reject(new TypeError("a product bug in the request builder")))).toMatchObject({ status: "unchecked" });
});
