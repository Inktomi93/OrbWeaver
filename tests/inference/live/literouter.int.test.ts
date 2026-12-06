// @subject packages/contracts/src/inference/builtin-providers.ts
// The built-in LiteRouter row against the live service, through the composed root: the add dialog's list read and one
// chat turn that ends with usage, and a plain id's chat-memory notice refused. Tagged `live`, so only `E2E_LIVE=1` runs it. It skips naming the key it looked for
// when none is set, and skips as "key unusable" when the service answers 401 or 403, so a dead key never reads as a
// product failure. It spends a few hundredths of a cent on the cheapest listed model.
import { lookup } from "node:dns/promises";
import type { ErrorSpelling, ModelListing } from "@orb/contracts/inference";
import { ProviderError } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import { operatorKey, PROVIDER_KEY_NAMES_BY_PROVIDER, readMainEnv } from "@orb/tooling/floor/process/operator-keys";
import { settledProviderError } from "../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, generationCapability, RUNTIME_KEY, wireConnection } from "../roles/runtime.fixtures.ts";

const PROVIDER = "literouter";
const KEY_NAMES = PROVIDER_KEY_NAMES_BY_PROVIDER.literouter;
// The operator's key, read through the one reader that never prints a value: the process env wins over the main
// checkout's env file, so this suite runs from a worktree whose own env file does not exist.
const KEY = KEY_NAMES.map((name) => operatorKey(name, readMainEnv())).find((key) => key !== null) ?? null;
const NO_KEY_REASON = `no LiteRouter key: ${KEY_NAMES.join(" and ")} are set in neither the environment nor the main checkout's env file`;
// A context-variant id, which sends the whole chat whatever the dashboard's memory settings are. A plain or `:metered`
// id answers the chat-memory setup notice at the default settings (docs/law/literouter-api-surface.md).
const MODEL = "gpt-4o-mini:full-context";
// A plain id: at the account's default memory settings it answers the notice, which costs nothing.
const NOTICE_MODEL = "gpt-4o-mini";
const NOTICE_SPELLING: ErrorSpelling = "literouter-memory-notice";
const MAX_TOKENS = 16;
const LIVE_TIMEOUT_MS = 60_000;

async function resolveHost(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true })).map((entry) => entry.address);
}

/** Why the service's own answer makes this key unusable, or undefined when the failure is not a verdict on the key. */
function keyUnusableReason(error: unknown): string | undefined {
  const status = error instanceof ProviderError ? error.apiErrorStatus : undefined;
  return status === HTTP_STATUS.unauthorized || status === HTTP_STATUS.forbidden ? `LiteRouter key unusable: the service answered ${status}` : undefined;
}

/** The same verdict from the list read, which reports a refused key as data. */
function listingKeyReason(listing: ModelListing): string | undefined {
  return !listing.listed && listing.keyRefused === true ? "LiteRouter key unusable: the list read refused it" : undefined;
}

type Skip = (note?: string) => never;

/** Runs a live body with the key, skipping with its reason when there is none or the service refuses it. */
async function withLiveKey(skip: Skip, body: (key: string, skip: Skip) => Promise<void>): Promise<void> {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  try {
    await body(KEY, skip);
  } catch (error) {
    const reason = keyUnusableReason(error);
    if (reason === undefined) {
      throw error;
    }
    return skip(reason);
  }
}

test(
  "the LiteRouter row lists chat models and runs one turn that ends with usage",
  { tags: ["live"], timeout: LIVE_TIMEOUT_MS },
  async ({ skip }) =>
    await withLiveKey(skip, async (key, skipKey) => {
      await using root = await createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
      const listing = await root.services.connection.draftCatalogModels({
        principal: await root.principalFor(root.ownerId),
        providerId: PROVIDER,
        key,
        signal: new AbortController().signal,
      });
      const refused = listingKeyReason(listing);
      if (refused !== undefined) {
        return skipKey(refused);
      }
      expect(listing.listed).toBe(true);
      const listed = listing.listed ? listing.models.find((model) => model.id === MODEL) : undefined;
      expect(listed).toMatchObject({ id: MODEL });
      expect(listed?.maxCompletionTokens).toBeGreaterThan(0);

      const connection = await wireConnection(root, {
        task: "chat",
        providerId: PROVIDER,
        model: MODEL,
        key,
        capability: generationCapability({ reasoning: { mode: "none", enabled: false } }),
      });
      const turn = await root.app.runtime.executor.runChatTurn({
        api: "chat-completions",
        connection,
        signal: new AbortController().signal,
        params: { maxOutputTokens: MAX_TOKENS },
        systemPrompt: { static: "Answer in two words.", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "Say hi." }] }],
      });
      // LiteRouter reports NO usage on a streamed reply. Its Streaming page shows the raw SSE frames (delta chunks, then
      // `[DONE]`) and names no usage frame; its Making Requests page documents the usage object on the buffered reply only;
      // and `stream_options`/`include_usage` appear nowhere in its docs — the chat route accepts any field silently, so
      // asking is not an error and simply buys nothing. A probe confirmed the same: 200, finish chunk with no `usage`. So a
      // null total here is the vendor's own answer, and the surface labels it by `costProvenance`, which stays
      // "unrecorded" rather than inventing a number.
      // The notice ends a turn as a refusal, so a settled turn with text is the model's own reply.
      expect(turn.reply.length).toBeGreaterThan(0);
      expect(turn.usage.tokensIn).toBeNull();
      expect(turn.usage.tokensOut).toBeNull();
      expect(turn.usage.costProvenance).toBe("unrecorded");
    }),
);

test(
  "a plain LiteRouter id at the default memory settings ends the turn as the chat-memory refusal",
  { tags: ["live"], timeout: LIVE_TIMEOUT_MS },
  async ({ skip }) =>
    await withLiveKey(skip, async (key) => {
      await using root = await createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
      const connection = await wireConnection(root, {
        task: "chat",
        providerId: PROVIDER,
        model: NOTICE_MODEL,
        key,
        capability: generationCapability({ reasoning: { mode: "none", enabled: false } }),
      });
      const { error } = await settledProviderError(() =>
        root.app.runtime.executor.runChatTurn({
          api: "chat-completions",
          connection,
          signal: new AbortController().signal,
          params: { maxOutputTokens: MAX_TOKENS },
          systemPrompt: { static: "Answer in two words.", dynamic: "" },
          history: [{ role: "user", content: [{ type: "text", text: "Say hi." }] }],
        }),
      );
      // The refusal is this account's state: an account with raised memory settings gets a real reply here instead.
      expect(error).toMatchObject({ kind: "invalid", retryable: false, detail: NOTICE_SPELLING });
    }),
);

// The list's image models answer on the row's image host; the cheapest listed one, at the smallest size it documents.
const IMAGE_MODEL = "dreamshaper-xl";
const IMAGE_SIZE = { width: 512, height: 512 };

test(
  "the LiteRouter row lists its image models and makes one image on the image host",
  { tags: ["live"], timeout: LIVE_TIMEOUT_MS },
  async ({ skip }) =>
    await withLiveKey(skip, async (key, skipKey) => {
      await using root = await createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
      const principal = await root.principalFor(root.ownerId);
      const signal = new AbortController().signal;
      const listing = await root.services.connection.draftCatalogModels({ principal, providerId: PROVIDER, key, signal });
      const refused = listingKeyReason(listing);
      if (refused !== undefined) {
        return skipKey(refused);
      }
      expect(listing.listed ? listing.models.find((model) => model.id === IMAGE_MODEL) : undefined).toMatchObject({ outputModalities: ["image"] });

      const credential = await root.services.credentials.add({ principal, provider: PROVIDER, key });
      const row = await root.services.connection.create({ principal, providerId: PROVIDER, credentialId: credential.id, baseUrl: null, model: IMAGE_MODEL });
      await root.services.connection.capabilities({ reach: "full", principal, connectionId: row.id, signal });
      const { resolved } = await root.app.runtime.resolve({ signal, principal, task: "generateImage", connectionId: row.id, reach: "held" });
      const result = await root.app.runtime.executor.generateImage({
        signal,
        connection: { ...resolved, task: "generateImage" },
        prompt: "a small red circle",
        size: IMAGE_SIZE,
      });
      expect(result.images).toHaveLength(1);
      expect(result.images[0]?.base64?.length).toBeGreaterThan(0);
    }),
);

/** The error a chat turn against a LiteRouter host answering `status` ends with, through the production executor. */
async function turnFailure(status: number): Promise<unknown> {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json({ error: { message: "refused" } }, { status })) });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: PROVIDER,
    model: MODEL,
    key: RUNTIME_KEY,
    capability: generationCapability({ reasoning: { mode: "none", enabled: false } }),
  });
  return await root.app.runtime.executor
    .runChatTurn({
      api: "chat-completions",
      connection,
      signal: new AbortController().signal,
      params: { maxOutputTokens: MAX_TOKENS },
      systemPrompt: { static: "Answer in two words.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Say hi." }] }],
    })
    .then(
      () => new Error("the turn was expected to fail"),
      (error: unknown) => error,
    );
}

test.for([401, 403])("a %i from the service reads as a dead key, and a plain bad request does not", async (status) => {
  expect(keyUnusableReason(await turnFailure(status))).toBe(`LiteRouter key unusable: the service answered ${status}`);
  expect(keyUnusableReason(await turnFailure(HTTP_STATUS.badRequest))).toBeUndefined();
});
