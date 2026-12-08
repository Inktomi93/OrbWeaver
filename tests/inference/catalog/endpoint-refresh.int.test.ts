// @subject packages/inference/src/roles/catalog-mirrors.ts
// @subject packages/inference/src/roles/runtime-reads.ts
// A server's model list and its detect answer are held between reads, so a changed server shows its old window until the
// admin refresh clears them. Clearing forgets them in memory and in the store, so a restart cannot read them back.
import { CUSTOM_OPENAI_PROVIDER_ID, contextLimitSource, providerIdSchema, requireGenerationRead } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { endpointDetectKey } from "#inference/contract/catalog-keys.ts";
import { createServerHarness } from "../roles/runtime.fixtures.ts";

const BASE_URL = "http://8.8.8.8:9999/v1";
const MODEL = "owned/model";
const FIRST_WINDOW = 8192;
const SECOND_WINDOW = 16_384;
const PROVIDER = CUSTOM_OPENAI_PROVIDER_ID;

test("the admin refresh forgets a server's held list and detect answer, so the next read sees the server as it is now", async () => {
  let served = FIRST_WINDOW;
  const listReads: string[] = [];
  await using root = await createServerHarness({
    providerFetch: (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/v1/models") {
        listReads.push(url.pathname);
        return Promise.resolve(Response.json({ object: "list", data: [{ id: MODEL, object: "model", ["max_model_len"]: served }] }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: PROVIDER,
    credentialId: null,
    baseUrl: BASE_URL,
    model: MODEL,
    declared: { kind: "generation" },
  });
  const windowNow = async (): Promise<{ readonly size: number; readonly guessed: boolean }> => {
    const { resolved } = await root.services.connection.resolve({
      reach: "full",
      signal: new AbortController().signal,
      principal,
      task: "chat",
      connectionId: row.id,
    });
    const read = requireGenerationRead(resolved);
    return { size: read.generation.context.window, guessed: contextLimitSource(read) === "guessed" };
  };

  expect(await windowNow()).toEqual({ size: FIRST_WINDOW, guessed: false });
  expect(await root.services.settings.getGlobalSetting(endpointDetectKey(BASE_URL))).not.toBeNull();

  // The server now serves a larger window; the held list still answers the old one.
  served = SECOND_WINDOW;
  expect(await windowNow()).toEqual({ size: FIRST_WINDOW, guessed: false });
  const readsBefore = listReads.length;

  expect(await root.services.connection.refreshCatalog({ providerId: providerIdSchema.parse(PROVIDER) })).toEqual({ state: "cleared" });
  // The detect answer is gone from the store with the mirror, so a restart cannot read it back.
  expect(await root.services.settings.getGlobalSetting(endpointDetectKey(BASE_URL))).toBeNull();
  expect(await windowNow()).toEqual({ size: SECOND_WINDOW, guessed: false });
  expect(listReads.length).toBeGreaterThan(readsBefore);
});
