// @subject packages/server/src/domain/credentials/verbs/replace.ts
// @subject packages/server/src/domain/credentials/verbs/remove.ts
// An authenticated endpoint's model list is its key's: two keys on one server can reach two lists. Replacing the key
// releases the list the old secret read, so the next read asks the new secret, and a read in flight when the key
// changes never re-seeds the old secret's answer. Removing the key drops the list it read from storage.

import { CUSTOM_OPENAI_PROVIDER_ID, requireGenerationRead } from "@orb/contracts/inference";
import { CATALOG_SETTINGS_PREFIX } from "@orb/contracts/settings";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";

const BASE_URL = "http://127.0.0.1:11434/v1";
const MODEL = "Qwen/Qwen3-8B";
const OLD_KEY = "replace-endpoint-old-key";
const NEW_KEY = "replace-endpoint-new-key";
const OLD_WINDOW = 40_960;
const NEW_WINDOW = 8192;
// The window each key's list states for the one model, so a read shows which secret's list answered it.
const WINDOW_BY_AUTHORIZATION: ReadonlyMap<string, number> = new Map([
  [`Bearer ${OLD_KEY}`, OLD_WINDOW],
  [`Bearer ${NEW_KEY}`, NEW_WINDOW],
]);

interface HeldList {
  /** Settles once the held read reached the server. */
  readonly arrived: Promise<void>;
  readonly release: () => void;
}

interface KeyedServer {
  readonly fetch: typeof fetch;
  /** Holds the next model list read at the server until it is released. */
  readonly holdNextList: () => HeldList;
}

/** A local server whose model list states the window the caller's key reaches; an unknown key is refused. */
function keyedServer(): KeyedServer {
  let held: { readonly arrive: () => void; readonly released: Promise<void> } | null = null;
  return {
    fetch: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      const window = WINDOW_BY_AUTHORIZATION.get(request.headers.get("authorization") ?? "");
      if (window === undefined) {
        return Response.json({ error: { message: "unknown key" } }, { status: HTTP_STATUS.unauthorized });
      }
      if (new URL(request.url).pathname.endsWith("/models") && held !== null) {
        const waiting = held;
        held = null;
        waiting.arrive();
        await waiting.released;
      }
      return Response.json({ data: [{ id: MODEL, ["owned_by"]: "vllm", ["max_model_len"]: window }] });
    },
    holdNextList: (): HeldList => {
      const arrived = Promise.withResolvers<void>();
      const released = Promise.withResolvers<void>();
      held = { arrive: (): void => arrived.resolve(), released: released.promise };
      return { arrived: arrived.promise, release: (): void => released.resolve() };
    },
  };
}

interface KeyedRow {
  readonly credentialId: UserCredentialId;
  readonly connectionId: UserConnectionId;
}

/** A custom endpoint row on the old key. */
async function keyedRow(root: ServerTestHarness): Promise<KeyedRow> {
  const principal = await root.principalFor(root.ownerId);
  const key = await root.services.credentials.add({ principal, provider: CUSTOM_OPENAI_PROVIDER_ID, key: OLD_KEY });
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: BASE_URL,
    credentialId: key.id,
    model: MODEL,
    label: "Keyed vLLM",
  });
  return { credentialId: key.id, connectionId: row.id };
}

/** The window the connection's list read states: the add flow's limits read, served from the row's model list. */
async function listedWindow(root: ServerTestHarness, connectionId: UserConnectionId): Promise<number> {
  const caller = await root.internalCallerFor(root.ownerId);
  return requireGenerationRead(capabilityReadOf(await caller.connection.capabilities({ connectionId, reach: "list" }))).generation.context.window;
}

async function replaceKey(root: ServerTestHarness, credentialId: UserCredentialId, key: string): Promise<void> {
  await root.services.credentials.replace({ principal: await root.principalFor(root.ownerId), credentialId, key });
}

test("after a key is replaced, the next model list read states what the new secret reaches", async () => {
  const server = keyedServer();
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, startJobs: false, providerFetch: server.fetch });
  const { credentialId, connectionId } = await keyedRow(root);
  // Positive control: the old key's list is held, so a second read answers from it.
  expect(await listedWindow(root, connectionId)).toBe(OLD_WINDOW);
  expect(await listedWindow(root, connectionId)).toBe(OLD_WINDOW);

  await replaceKey(root, credentialId, NEW_KEY);
  expect(await listedWindow(root, connectionId)).toBe(NEW_WINDOW);
});

/** The stored model lists an admin's settings read shows under the catalog namespace for one key. */
async function storedListKeys(root: ServerTestHarness, credentialId: UserCredentialId): Promise<string[]> {
  const admin = await root.internalCallerFor(root.ownerId);
  const { rows } = await admin.settings.listGlobalSettings();
  return rows.map(({ key }) => key).filter((key) => key.startsWith(CATALOG_SETTINGS_PREFIX) && key.includes(credentialId));
}

test("removing a key drops the model list it read from the stored settings", async () => {
  const server = keyedServer();
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, startJobs: false, providerFetch: server.fetch });
  const { credentialId, connectionId } = await keyedRow(root);
  expect(await listedWindow(root, connectionId)).toBe(OLD_WINDOW);
  // Positive control: the list the key read is stored under its key.
  expect(await storedListKeys(root, credentialId)).not.toEqual([]);

  await root.services.credentials.remove({ principal: await root.principalFor(root.ownerId), credentialId });
  expect(await storedListKeys(root, credentialId)).toEqual([]);
});

test("a list read in flight while the key is replaced does not leave the old secret's list behind", async () => {
  const server = keyedServer();
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, startJobs: false, providerFetch: server.fetch });
  const { credentialId, connectionId } = await keyedRow(root);
  // The row's create already read the list; a replace leaves the next read to dial afresh, on the new key.
  await replaceKey(root, credentialId, NEW_KEY);
  const held = server.holdNextList();
  const inFlight = listedWindow(root, connectionId);
  await held.arrived;

  await replaceKey(root, credentialId, OLD_KEY);
  held.release();
  // Whatever the read that started on the replaced key answers, the list it fetched is never held for the row.
  await inFlight;
  expect(await listedWindow(root, connectionId)).toBe(OLD_WINDOW);
});
