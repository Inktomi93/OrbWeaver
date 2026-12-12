// @subject packages/inference/src/catalog/joined-warm.ts
// @subject packages/inference/src/roles/catalog-warms.ts
// An HTTP catalog warm (a server's model list, its detect probe, the OpenRouter catalog) is one request per mirror key,
// shared by every caller that waits on it. When the last waiter aborts, the request is aborted too, so no socket stays
// open for a read nobody waits on, and a waiter that leaves while another still waits leaves the request running. Each
// case holds the warm's request until it is aborted, aborts its callers, and reads the request's own signal.
import { CUSTOM_OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { ProviderError } from "@orb/inference";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createRuntimeRoot, RUNTIME_ENDPOINT, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const CANCELLED = { kind: "aborted" } as const;

type ProviderFetch = NonNullable<Parameters<typeof createRuntimeRoot>[0]>["providerFetch"];

interface HeldWarm {
  readonly providerFetch: NonNullable<ProviderFetch>;
  /** The held request's signal, once the warm has sent it. */
  readonly held: Promise<AbortSignal>;
  /** Start holding: saving the row reads the provider too, and that read is answered. */
  readonly arm: (root: ServerTestHarness) => void;
}

/** A provider that holds the first request `matches` accepts, once armed, until that request is aborted. */
function holding(matches: (url: URL) => boolean): HeldWarm {
  const { promise: held, resolve } = Promise.withResolvers<AbortSignal>();
  let armed = false;
  return {
    held,
    providerFetch: (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (!(armed && matches(new URL(request.url)))) {
        // Saving the row warms too; that read is refused, so nothing is listed for the armed read to reuse.
        return Promise.resolve(Response.json({ error: { message: "unavailable" } }, { status: 503 }));
      }
      resolve(request.signal);
      return new Promise<Response>((_, reject) => {
        request.signal.addEventListener("abort", () => reject(new Error("the held request was aborted", { cause: request.signal.reason })), {
          once: true,
        });
      });
    },
    arm: (root): void => {
      armed = true;
      // Past the hold on the refused read, so the armed resolve dials again rather than sharing that answer.
      root.clock.advance(MS_PER_MINUTE);
    },
  };
}

/** Resolve `connectionId` in full under `signal`, the read that warms its facts. */
async function resolveFull(
  root: ServerTestHarness,
  connectionId: Parameters<ServerTestHarness["app"]["runtime"]["resolve"]>[0]["connectionId"],
  signal: AbortSignal,
): Promise<unknown> {
  const principal = await root.principalFor(root.ownerId);
  return await root.app.runtime.resolve({ signal, principal, task: "chat", connectionId, reach: "full" });
}

/** Abort the only caller while its warm's request is held; returns that request's signal. */
async function abortOnlyWaiter(warm: HeldWarm, root: ServerTestHarness, connectionId: Parameters<typeof resolveFull>[1]): Promise<AbortSignal> {
  const caller = new AbortController();
  warm.arm(root);
  const resolving = resolveFull(root, connectionId, caller.signal);
  const request = await warm.held;
  // Positive control: the request is live when the caller leaves.
  expect(request.aborted).toBe(false);
  caller.abort();
  await expect(resolving).rejects.toBeInstanceOf(ProviderError);
  await expect(resolving).rejects.toMatchObject(CANCELLED);
  return request;
}

/** Two callers start in one tick and share the warm's one request; abort each in turn. Returns whether the request was
 *  aborted once the first caller left, and the request's signal once both have. */
async function abortEachOfTwo(
  warm: HeldWarm,
  root: ServerTestHarness,
  connectionId: Parameters<typeof resolveFull>[1],
): Promise<{ readonly afterFirst: boolean; readonly request: AbortSignal }> {
  const first = new AbortController();
  const second = new AbortController();
  warm.arm(root);
  const resolving = [resolveFull(root, connectionId, first.signal), resolveFull(root, connectionId, second.signal)] as const;
  const request = await warm.held;
  first.abort();
  await expect(resolving[0]).rejects.toMatchObject(CANCELLED);
  const afterFirst = request.aborted;
  second.abort();
  await expect(resolving[1]).rejects.toMatchObject(CANCELLED);
  return { afterFirst, request };
}

test("the last waiter's abort ends a server's model-list warm", async () => {
  const warm = holding((url) => url.pathname.endsWith("/models"));
  await using root = await createRuntimeRoot({ providerFetch: warm.providerFetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "deepseek", key: RUNTIME_KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: "deepseek",
    credentialId: credential.id,
    baseUrl: null,
    model: "deepseek-flash",
  });
  const request = await abortOnlyWaiter(warm, root, row.id);
  await expect.poll(() => request.aborted).toBe(true);
});

test("the last waiter's abort ends a server's detect warm", async () => {
  const warm = holding(() => true);
  await using root = await createRuntimeRoot({ providerFetch: warm.providerFetch });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: RUNTIME_ENDPOINT,
    model: "local-model",
  });
  const request = await abortOnlyWaiter(warm, root, row.id);
  await expect.poll(() => request.aborted).toBe(true);
});

test("the last waiter's abort ends the OpenRouter catalog warm", async () => {
  const warm = holding((url) => url.pathname.endsWith("/models"));
  await using root = await createRuntimeRoot({ providerFetch: warm.providerFetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: "vendor/chat-model",
  });
  const request = await abortOnlyWaiter(warm, root, row.id);
  await expect.poll(() => request.aborted).toBe(true);
});

test("a server's model-list warm is one request for two callers, and runs until the second leaves", async () => {
  const warm = holding((url) => url.pathname.endsWith("/models"));
  await using root = await createRuntimeRoot({ providerFetch: warm.providerFetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "deepseek", key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: "deepseek", credentialId: credential.id, baseUrl: null, model: "deepseek-flash" });
  const { afterFirst, request } = await abortEachOfTwo(warm, root, row.id);
  expect(afterFirst).toBe(false);
  await expect.poll(() => request.aborted).toBe(true);
});

test("a server's detect warm is one request for two callers, and runs until the second leaves", async () => {
  const warm = holding(() => true);
  await using root = await createRuntimeRoot({ providerFetch: warm.providerFetch });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: RUNTIME_ENDPOINT,
    model: "local-model",
  });
  const { afterFirst, request } = await abortEachOfTwo(warm, root, row.id);
  expect(afterFirst).toBe(false);
  await expect.poll(() => request.aborted).toBe(true);
});

test("the OpenRouter catalog warm is one request for two callers, and runs until the second leaves", async () => {
  const warm = holding((url) => url.pathname.endsWith("/models"));
  await using root = await createRuntimeRoot({ providerFetch: warm.providerFetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: "vendor/chat-model",
  });
  const { afterFirst, request } = await abortEachOfTwo(warm, root, row.id);
  expect(afterFirst).toBe(false);
  await expect.poll(() => request.aborted).toBe(true);
});

/** {@link holding} over `/models`, whose reads answer `list` once `heal` runs; `answered` counts them. */
function cancelledThenHealthy(list: unknown): HeldWarm & { readonly heal: () => void; readonly answered: () => number } {
  const held = holding((url) => url.pathname.endsWith("/models"));
  const state = { healthy: false, answered: 0 };
  return {
    ...held,
    providerFetch: (input, init): Promise<Response> => {
      if (state.healthy && new URL(new Request(input, init).url).pathname.endsWith("/models")) {
        state.answered += 1;
        return Promise.resolve(Response.json(list));
      }
      return held.providerFetch(input, init);
    },
    heal: (): void => {
      state.healthy = true;
    },
    answered: () => state.answered,
  };
}

// A cancel says nothing about the server, so the next read dials again at once rather than taking the cancel as a dead
// server for the failure hold.
test("after the last waiter cancels a model-list warm, the next read dials the healthy server at once", async () => {
  const warm = cancelledThenHealthy({ object: "list", data: [{ id: "deepseek-flash", object: "model", ["owned_by"]: "deepseek" }] });
  await using root = await createRuntimeRoot({ providerFetch: warm.providerFetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "deepseek", key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: "deepseek", credentialId: credential.id, baseUrl: null, model: "deepseek-flash" });
  const request = await abortOnlyWaiter(warm, root, row.id);
  await expect.poll(() => request.aborted).toBe(true);
  warm.heal();
  // The control: nothing has answered yet, so a dial below is the next read's own.
  expect(warm.answered()).toBe(0);

  await resolveFull(root, row.id, new AbortController().signal);
  expect(warm.answered()).toBe(1);
});
