// @subject packages/inference/src/resolve/availability.ts
// A row whose HTTP route names no server can carry no request, so its resolve is refused; that refusal is the row's own
// state, read as `endpoint-unreachable`. The Connections page still reads: the row is listed, its role carries the cause,
// every other row and role reads as it did, and the composer's verdict names the cause rather than failing the read.
// The editor's capability read answers the row's no-server-url state.
import { OPENROUTER_PROVIDER_ID, providerDefSchema } from "@orb/contracts/inference";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";

// An admin row that names no server and has no key: nothing a connection on it adds can supply one.
const NOWHERE = providerDefSchema.parse({
  id: "acme-nowhere",
  label: "Acme Nowhere",
  auth: "none",
  catalog: "url",
  metered: false,
  routes: [{ wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] }],
});

const NO_DIAL: typeof fetch = () => Promise.reject(new Error("no provider is dialled by a readout"));

test("a row that names no server reads unavailable as unreachable and leaves every other row and role readable", async () => {
  await using root = await createServerHarness({
    secretBoxKey: SECRET_BOX_TEST_KEY,
    startJobs: false,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    providerFetch: NO_DIAL,
  });
  const principal = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  await root.services.connection.createAdminProvider({ principal, provider: NOWHERE });
  const nowhere = await caller.connection.create({ providerId: NOWHERE.id, credentialId: null, baseUrl: null, model: "any-model" });
  const key = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: "sk-or-healthy-fixture-key-0000000000" });
  const healthy = await caller.connection.create({
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: key.id,
    baseUrl: null,
    model: "openai/gpt-6-luna",
    allowBackground: true,
  });
  await caller.connection.setBinding({ task: "chat", connectionId: nowhere.id });
  await caller.connection.setBinding({ task: "summarize", connectionId: healthy.id });

  expect((await caller.connection.list()).map((row) => row.id)).toEqual(expect.arrayContaining([nowhere.id, healthy.id]));
  const roles = await caller.connection.listBindings();
  expect(roles.find((role) => role.task === "chat")).toMatchObject({
    binding: { connectionId: nowhere.id },
    resolved: null,
    unavailableCause: "endpoint-unreachable",
  });
  // Positive control: the healthy row's role resolves beside the refused one.
  expect(roles.find((role) => role.task === "summarize")).toMatchObject({
    binding: { connectionId: healthy.id },
    resolved: { connectionId: healthy.id },
    unavailableCause: null,
  });
  const signal = new AbortController().signal;
  await expect(root.services.connection.availability({ task: "chat", principal, signal, reach: "held" })).resolves.toEqual({
    available: false,
    cause: "endpoint-unreachable",
  });
  await expect(root.services.connection.availability({ task: "summarize", principal, signal, reach: "held" })).resolves.toEqual({ available: true });
  // The editor's capability read answers the row's state rather than failing, so the editor can say what it needs.
  await expect(caller.connection.capabilities({ connectionId: nowhere.id, reach: "full" })).resolves.toEqual({ state: "no-server-url" });
  await expect(caller.connection.capabilities({ connectionId: healthy.id, reach: "held" })).resolves.toMatchObject({
    state: "read",
    route: { provider: OPENROUTER_PROVIDER_ID },
  });
});
