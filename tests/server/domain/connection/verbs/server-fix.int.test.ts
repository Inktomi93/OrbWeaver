// A turn the server refused for a fact about itself offers a fix, and `applyServerFix` saves it on the connection: the
// refused sampler leaves the next turn's body, the parallel-calls statement turns off, and the role floor rises to the
// level the fix names. Only the field the fix names changes, a fix the connection already states writes nothing, and a
// foreign or missing connection is refused exactly as `update` refuses it.
// @subject packages/server/src/domain/connection/verbs/server-fix.ts

import type { DeclaredCapability, ServerFactFix } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES, CUSTOM_OPENAI_PROVIDER_ID, DEFAULT_SAMPLER_KEYS } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { capabilityReadOf, openAiServer, resolvedFor, transcriptConnection } from "@orb/testkit/node/helpers";

const LOCAL_BASE = "http://127.0.0.1:8703/v1";
const CUSTOM = CUSTOM_OPENAI_PROVIDER_ID;
const TOP_K = DEFAULT_SAMPLER_KEYS.topK;
const TEMPERATURE = DEFAULT_SAMPLER_KEYS.temperature;
const SAMPLING = { temperature: { min: 0, max: 2 }, topK: { min: 0, max: 200 } };
const TOOLS = { parallel: true };
const ownServer: DeclaredCapability = {
  kind: "generation",
  server: { detectServer: false },
  generation: { sampling: SAMPLING, tools: TOOLS, context: { window: 32_768 } },
};
const signal = new AbortController().signal;
const loopback = { networkExecution: { resolver: (): Promise<string[]> => Promise.resolve(["127.0.0.1"]) } };

test("a refused top_k offers the fix that removes it from the next turn's body, and nothing else changes", async () => {
  const recorded: RecordedRequest[] = [];
  // The first request is refused naming the field it sent; the second, after the fix, answers.
  using server = openAiServer(
    recorded,
    () => (recorded.length === 1 ? { status: 400, error: `Unrecognized request argument supplied: ${TOP_K}`, param: TOP_K } : { content: "ok" }),
    2,
  );
  await using root = await createServerHarness({ providerFetch: server.execute, ...loopback });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: "own-model",
    declared: ownServer,
  });
  const turn = async (): Promise<unknown> => {
    const { resolved } = await root.app.runtime.resolve({ signal, principal, task: "chat", connectionId: row.id, reach: "held" });
    return root.app.runtime.executor.runChatTurn({
      signal,
      connection: transcriptConnection(resolvedFor(resolved, "chat")),
      params: { temperature: 0.7, topK: 40 },
      systemPrompt: { static: "You are terse.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
    });
  };

  const refused: unknown = await turn().then(
    () => null,
    (error: unknown) => error,
  );
  expect(refused).toMatchObject({ kind: "invalid", serverFact: { kind: "sampler", knob: "topK" } });
  expect(recorded[0]?.body).toMatchObject({ [TOP_K]: 40, [TEMPERATURE]: 0.7 });

  const fixed = await root.services.connection.applyServerFix({ principal, connectionId: row.id, fix: { kind: "sampler", knob: "topK" }, signal });
  // Only the sampler set changed: the server statement and the other facts are as they were.
  expect(fixed.declared).toEqual({ ...ownServer, generation: { ...ownServer.generation, sampling: { temperature: SAMPLING.temperature } } });

  await turn();
  const next = present(recorded[1]).body;
  expect(next).not.toHaveProperty(TOP_K);
  // The control: the sampler the server takes still rides.
  expect(next).toMatchObject({ [TEMPERATURE]: 0.7 });
});

test("the parallel-calls and role fixes write their one field, tighten only, and a fix already stated writes nothing", async () => {
  await using root = await createServerHarness(loopback);
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: "own-model",
    declared: ownServer,
  });
  const apply = (fix: ServerFactFix): ReturnType<typeof root.services.connection.applyServerFix> =>
    root.services.connection.applyServerFix({ principal, connectionId: row.id, fix, signal });

  const parallel = await apply({ kind: "parallel-control" });
  expect(parallel.declared?.generation).toEqual({ ...ownServer.generation, tools: { ...TOOLS, parallelControl: false } });

  const merged = await apply({ kind: "roles", floor: "merge" });
  expect(merged.declared?.generation?.turns).toEqual({ roleHandlingFloor: "merge" });
  expect(merged.declared?.generation?.tools).toEqual({ ...TOOLS, parallelControl: false });

  // A looser level than the one stated is no fix: the stated floor stays, and the row is not written.
  const looser = await apply({ kind: "roles", floor: "none" });
  expect(looser.declared?.generation?.turns).toEqual({ roleHandlingFloor: "merge" });
  expect(looser.updatedAt).toBe(merged.updatedAt);

  const stricter = await apply({ kind: "roles", floor: "semi-strict" });
  expect(stricter.declared?.generation?.turns).toEqual({ roleHandlingFloor: "semi-strict" });
});

test("a foreign or missing connection is refused as update refuses it, and the foreign row is unchanged", async ({ ownerCaller, otherCaller, ids }) => {
  const input = { providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "own-model", declared: ownServer } as const;
  const own = await ownerCaller.connection.create(input);
  const foreign = await otherCaller.connection.create(input);
  const fix: ServerFactFix = { kind: "sampler", knob: "topK" };
  const missing = ids.typeId(ID_PREFIX.userConnection);

  // The control: the owner's own row takes the fix.
  await expect(ownerCaller.connection.applyServerFix({ connectionId: own.id, fix })).resolves.toMatchObject({
    declared: { generation: { sampling: { temperature: SAMPLING.temperature } } },
  });
  for (const connectionId of [foreign.id, missing]) {
    const refusal = { code: "BAD_REQUEST", message: `connection ${connectionId} not found`, cause: { code: CONNECTION_OP_CODES.notFound } };
    await expect(ownerCaller.connection.update({ connectionId, patch: { label: "taken" } })).rejects.toMatchObject(refusal);
    await expect(ownerCaller.connection.applyServerFix({ connectionId, fix })).rejects.toMatchObject(refusal);
  }
  expect((await otherCaller.connection.get({ connectionId: foreign.id })).declared).toEqual(ownServer);
});

test("the roles fix on a built-in row states the floor, and the floor wins the fold over the row's own", async () => {
  await using root = await createServerHarness(loopback);
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({ principal, providerId: "llama-cpp", credentialId: null, baseUrl: LOCAL_BASE, model: "own-model" });
  const floorOf = async (): Promise<unknown> => {
    const { capability } = capabilityReadOf(await root.services.connection.capabilities({ principal, connectionId: row.id, signal, reach: "held" }));
    return capability.kind === "generation" ? capability.generation.turns?.roleHandlingFloor : null;
  };
  // The control: the row states no floor as strict as the fix.
  expect(await floorOf()).not.toBe("semi-strict");
  const fixed = await root.services.connection.applyServerFix({ principal, connectionId: row.id, fix: { kind: "roles", floor: "semi-strict" }, signal });
  expect(fixed.declared?.generation).toEqual({ turns: { roleHandlingFloor: "semi-strict" } });
  expect(await floorOf()).toBe("semi-strict");
});
