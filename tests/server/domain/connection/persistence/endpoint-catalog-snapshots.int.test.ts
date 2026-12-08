// A forced catalog refresh of a fixed-URL provider forgets the stored endpoint snapshots under that URL, so a restart
// cannot read a forgotten answer back, and keeps every other provider's snapshots. Every row is written by the product's
// own read (a connection resolving at full reach against a scripted list); this suite reads the `settings` rows the
// mirrors left, which only a persistence suite may.
// @subject packages/inference/src/roles/catalog-mirrors.ts
// @subject packages/inference/src/roles/runtime-reads.ts
import { BUILTIN_PROVIDERS, CUSTOM_OPENAI_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { CATALOG_SETTINGS_PREFIX } from "@orb/contracts/settings";
import { settings } from "@orb/db";
import { makeProviderRow, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";

const FIXED_URL_PROVIDER = NANOGPT_PROVIDER_ID;
const OPEN_URL_PROVIDER = CUSTOM_OPENAI_PROVIDER_ID;
const ENDPOINT_ROWS = `${CATALOG_SETTINGS_PREFIX}endpoint:`;
const OPEN_URL = "http://8.8.4.4:9999/v1";
const MODEL = "owned/model";
const KEY = "synthetic-snapshot-key";

type Root = Awaited<ReturnType<typeof createServerHarness>>;

function baseUrlOf(providerId: string): string {
  const baseUrl = BUILTIN_PROVIDERS.find((provider) => provider.id === providerId)?.baseUrl;
  if (baseUrl === undefined) {
    throw new Error(`the built-in ${providerId} row carries no baseUrl`);
  }
  return baseUrl;
}

/** The stored catalog snapshot keys, in key order. */
async function catalogKeys(root: Root): Promise<string[]> {
  const rows = await root.db.select({ key: settings.key }).from(settings);
  return rows
    .map(({ key }) => key)
    .filter((key) => key.startsWith(CATALOG_SETTINGS_PREFIX))
    .toSorted();
}

/** Every list the three vendors serve answers one row; anything else is a 404. */
const vendors: typeof fetch = (input) => {
  const { pathname } = new URL(input instanceof Request ? input.url : String(input));
  return pathname.endsWith("/models")
    ? Promise.resolve(Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] }))
    : Promise.resolve(new Response(null, { status: 404 }));
};

async function readOn(root: Root, providerId: string, baseUrl: string | null): Promise<void> {
  const principal = await root.principalFor(root.ownerId);
  const credentialId =
    baseUrl === null && providerId !== OPEN_URL_PROVIDER ? (await root.services.credentials.add({ principal, provider: providerId, key: KEY })).id : null;
  const row = await root.services.connection.create({ principal, providerId, credentialId, baseUrl, model: MODEL, declared: { kind: "generation" } });
  await root.services.connection.capabilities({ reach: "full", principal, connectionId: row.id, signal: new AbortController().signal });
}

test("refreshing a fixed-URL provider deletes the snapshots its reads wrote and keeps every other provider's", async () => {
  await using root = await createServerHarness({
    providerFetch: vendors,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  await readOn(root, FIXED_URL_PROVIDER, null);
  await readOn(root, OPEN_URL_PROVIDER, OPEN_URL);
  await readOn(root, OPENROUTER_PROVIDER_ID, null);

  const own = `${CATALOG_SETTINGS_PREFIX}endpoint:${baseUrlOf(FIXED_URL_PROVIDER)}#`;
  const before = await catalogKeys(root);
  // The positive controls: the provider's own read left rows under its URL, and the other two providers left rows beside them.
  expect(before.filter((key) => key.startsWith(own))).not.toEqual([]);
  expect(before.filter((key) => !key.startsWith(own))).not.toEqual([]);

  expect(await root.services.connection.refreshCatalog({ providerId: providerIdSchema.parse(FIXED_URL_PROVIDER) })).toEqual({ state: "cleared" });

  expect(await catalogKeys(root)).toEqual(before.filter((key) => !key.startsWith(own)));
});

// An admin row with a fixed URL and server detection, behind a llama-swap proxy: its model's own list is read at the
// upstream under the proxy's root, a second prefix the refresh must forget.
const PROXY_ROW = "llama-box";
const PROXY_ROOT = "http://8.8.8.8:9999";
const PROXY_MODEL = "org/qwen3.8-27b";
const PROXY_UPSTREAM = `${ENDPOINT_ROWS}${PROXY_ROOT}/upstream/`;
const PROXY_ROUTES: Readonly<Record<string, () => Response>> = {
  "/v1/models": () => Response.json({ object: "list", data: [{ id: PROXY_MODEL, object: "model", ["owned_by"]: "llama-swap" }] }),
  "/api/version": () => Response.json({ ["build_date"]: "2026-11-01T00:58:35Z", commit: "9fbc47c", version: "v269" }),
  "/running": () =>
    Response.json({ running: [{ model: PROXY_MODEL, state: "ready", cmd: "run", proxy: "http://llm:8901", ttl: 1, name: "", description: "" }] }),
  [`/upstream/${PROXY_MODEL}/v1/models`]: () =>
    Response.json({ object: "list", data: [{ id: PROXY_MODEL, object: "model", ["owned_by"]: "vllm", ["max_model_len"]: 4096 }] }),
};

test("refreshing a fixed-URL proxy row deletes its detect answer and its model's upstream list, and keeps another row's", async () => {
  await using root = await createServerHarness({
    providerFetch: (input) =>
      Promise.resolve(PROXY_ROUTES[new URL(input instanceof Request ? input.url : String(input)).pathname]?.() ?? new Response(null, { status: 404 })),
  });
  const principal = await root.principalFor(root.ownerId);
  const row = makeProviderRow(PROXY_ROW, { auth: "none", baseUrl: `${PROXY_ROOT}/v1`, features: { detectServer: true } });
  await root.services.connection.createAdminProvider({ principal, provider: row });
  const kept = await root.services.connection.create({
    principal,
    providerId: providerIdSchema.parse(OPEN_URL_PROVIDER),
    credentialId: null,
    baseUrl: OPEN_URL,
    model: MODEL,
    declared: { kind: "generation" },
  });
  const owned = await root.services.connection.create({
    principal,
    providerId: row.id,
    credentialId: null,
    baseUrl: null,
    model: PROXY_MODEL,
    declared: { kind: "generation" },
  });
  for (const { id } of [kept, owned]) {
    await root.services.connection.capabilities({ reach: "full", principal, connectionId: id, signal: new AbortController().signal });
  }

  const own = `${ENDPOINT_ROWS}${PROXY_ROOT}/v1#`;
  const before = await catalogKeys(root);
  // The positive controls: the row's detect answer and its upstream list are stored, beside the other row's.
  expect(before.filter((key) => key.startsWith(own))).not.toEqual([]);
  expect(before.filter((key) => key.startsWith(PROXY_UPSTREAM))).not.toEqual([]);
  const survivors = before.filter((key) => !(key.startsWith(own) || key.startsWith(PROXY_UPSTREAM)));
  expect(survivors).not.toEqual([]);

  expect(await root.services.connection.refreshCatalog({ providerId: row.id })).toEqual({ state: "cleared" });

  expect(await catalogKeys(root)).toEqual(survivors);
});
