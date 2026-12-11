// 4672: the OpenAI row offers `/responses` beside `/chat-completions`, so a 6.x model's tool task has a route that
// carries it. The curated cells keep the chat strike and state tools on the responses route, and the same server, key
// and connection serve both — the pin chooses, and no user has to know which protocol carries the tools.
// @subject packages/inference/src/capability/sources/curated/openai.ts

import type { CapabilityExplanation } from "@orb/contracts/inference";
import { leafAt, OPENAI_PROVIDER_ID, providerIdSchema, requireGenerationRead } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { createServerHarness } from "../roles/runtime.fixtures.ts";

const MODEL = "gpt-6.2-sol";
const KEY = "openai-route-key";

/** The vendor's model list; a tool resolve reads facts, it never dials a turn. */
const server: typeof fetch = (input, init) => {
  const { hostname, pathname } = new URL(new Request(input, init).url);
  return Promise.resolve(
    hostname === "api.openai.com" && pathname.endsWith("/models")
      ? Response.json({ object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "openai" }] })
      : new Response("not found", { status: 404 }),
  );
};

// The older `-pro` ids keep their mode fixed, so the row states no choice on them.
const FIXED_PRO_MODEL = "gpt-6.2-sol-pro";

test("the Responses route states the reasoning execution modes on a plain id, and no route states them on a -pro id", async () => {
  const catalog: typeof fetch = (input, init) => {
    const { hostname, pathname } = new URL(new Request(input, init).url);
    return Promise.resolve(
      hostname === "api.openai.com" && pathname.endsWith("/models")
        ? Response.json({
            object: "list",
            data: [MODEL, FIXED_PRO_MODEL].map((id) => ({ id, object: "model", ["owned_by"]: "openai" })),
          })
        : new Response("not found", { status: 404 }),
    );
  };
  await using root = await createServerHarness({ startJobs: false, providerFetch: catalog, secretBoxKey: SECRET_BOX_TEST_KEY });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: KEY });
  const principal = await root.principalFor(root.ownerId);
  const modesOn = async (model: string, api: "chat-completions" | "responses"): Promise<readonly string[] | undefined> => {
    const connection = await caller.connection.create({
      providerId: providerIdSchema.parse(OPENAI_PROVIDER_ID),
      credentialId: credential.id,
      baseUrl: null,
      model,
      api,
    });
    const resolved = await root.app.runtime.resolve({
      reach: "full",
      principal,
      task: "chat",
      connectionId: connection.id,
      signal: new AbortController().signal,
    });
    const { capability } = resolved.resolved;
    return capability.kind === "generation" ? capability.generation.reasoning.executionModes : undefined;
  };
  expect(await modesOn(MODEL, "responses"), "the Responses body's reasoning.mode choices").toEqual(["standard", "pro"]);
  // The fact's attempt is the curated row, not a guess from the server's catalog.
  const connection = await caller.connection.create({
    providerId: providerIdSchema.parse(OPENAI_PROVIDER_ID),
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    api: "responses",
  });
  const explanation = await root.services.connection.explain({ principal, connectionId: connection.id, task: "chat", signal: new AbortController().signal });
  const modes = leafAt(requireGenerationRead(explanation).leaves, ["reasoning", "executionModes"]);
  expect(modes?.attempts.find((attempt) => attempt.won)).toMatchObject({ source: "curated", value: ["standard", "pro"] });
  // Controls: Chat Completions has no `reasoning.mode`, and the `-pro` id is served with its mode already.
  expect(await modesOn(MODEL, "chat-completions")).toBeUndefined();
  expect(await modesOn(FIXED_PRO_MODEL, "responses")).toBeUndefined();
});

test("a 6.2 tool task resolves on the Responses route, which states tools with the vendor's cite", async () => {
  await using root = await createServerHarness({ startJobs: false, providerFetch: server, secretBoxKey: SECRET_BOX_TEST_KEY });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: KEY });
  const principal = await root.principalFor(root.ownerId);
  const connect = async (api: "chat-completions" | "responses"): Promise<Awaited<ReturnType<typeof caller.connection.create>>> =>
    await caller.connection.create({ providerId: providerIdSchema.parse(OPENAI_PROVIDER_ID), credentialId: credential.id, baseUrl: null, model: MODEL, api });

  // Chat is the strike: the same model on that api states no tools, which is why the route exists.
  const chat = await root.app.runtime.resolve({
    reach: "full",
    principal,
    task: "buddy",
    connectionId: (await connect("chat-completions")).id,
    signal: new AbortController().signal,
  });
  expect(chat.resolved.api).toBe("chat-completions");
  expect(chat.resolved.capability.kind === "generation" ? chat.resolved.capability.generation.tools : undefined).toBeUndefined();

  // Responses carries them, and the fact's winning attempt is the curated cite the item asks for.
  const responses = await connect("responses");
  const resolved = await root.app.runtime.resolve({
    reach: "full",
    principal,
    task: "buddy",
    connectionId: responses.id,
    signal: new AbortController().signal,
  });
  expect(resolved.resolved.api).toBe("responses");
  const capability = resolved.resolved.capability;
  if (capability.kind !== "generation") {
    throw new Error("a buddy task resolved to a non-generation capability");
  }
  expect(capability.generation.tools).toMatchObject({ parallel: true });

  const explanation = await root.services.connection.explain({ principal, connectionId: responses.id, task: "buddy", signal: new AbortController().signal });
  const tools = leafAt(requireGenerationRead(explanation).leaves, ["tools"]);
  expect(tools?.value).toMatchObject({ parallel: true });
  // The attempt carries WHO spoke, not the prose that justifies it: the cite is the curated row's evidence, which the
  // explain surface deliberately keeps off the wire. What a reader needs here is that curated is what won.
  expect(tools?.attempts.find((attempt) => attempt.won)).toMatchObject({ source: "curated", value: { parallel: true } });
});

test("an auto connection falls through to the route that carries the task, and stays put when the first one serves it", async () => {
  await using root = await createServerHarness({ startJobs: false, providerFetch: server, secretBoxKey: SECRET_BOX_TEST_KEY });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: KEY });
  const principal = await root.principalFor(root.ownerId);
  const auto = await caller.connection.create({
    providerId: providerIdSchema.parse(OPENAI_PROVIDER_ID),
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    api: "auto",
  });
  const on = async (task: "chat" | "buddy"): Promise<Awaited<ReturnType<typeof root.app.runtime.resolve>>["resolved"]> =>
    (await root.app.runtime.resolve({ reach: "full", principal, task, connectionId: auto.id, signal: new AbortController().signal })).resolved;

  // A tool task cannot ride the chat route for this model, so `auto` offers the row's other routes before refusing.
  const buddy = await on("buddy");
  expect(buddy.api).toBe("responses");
  expect(buddy.capability.kind === "generation" ? buddy.capability.generation.tools : undefined).toMatchObject({ parallel: true });
  expect(buddy.requirement.ok).toBe(true);

  // The control: an ordinary chat turn keeps the first route in row order, which is what row order is for.
  expect((await on("chat")).api).toBe("chat-completions");
});

test("an auto connection that falls through explains the winning route, exactly as the same connection pinned to it", async () => {
  await using root = await createServerHarness({ startJobs: false, providerFetch: server, secretBoxKey: SECRET_BOX_TEST_KEY });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: KEY });
  const principal = await root.principalFor(root.ownerId);
  const connect = async (api: "auto" | "responses"): Promise<Awaited<ReturnType<typeof caller.connection.create>>> =>
    await caller.connection.create({ providerId: providerIdSchema.parse(OPENAI_PROVIDER_ID), credentialId: credential.id, baseUrl: null, model: MODEL, api });
  const explainOn = async (connectionId: UserConnectionId): Promise<CapabilityExplanation> =>
    await root.services.connection.explain({ principal, connectionId, task: "buddy", signal: new AbortController().signal });

  const auto = await explainOn((await connect("auto")).id);
  const pinned = await explainOn((await connect("responses")).id);

  // The chat route lost this task, so its attempts are not tried sources of the route that won.
  expect(pinned.route.api).toBe("responses");
  expect(auto).toEqual(pinned);
});
