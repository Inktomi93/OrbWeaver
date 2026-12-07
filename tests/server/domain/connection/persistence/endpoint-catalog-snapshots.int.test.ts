// A forced catalog refresh forgets the stored catalog snapshots of the mirrors it names, so a restart cannot read a
// forgotten answer back. A provider with a fixed URL forgets the rows under that URL and under its proxy-upstream prefix,
// and keeps the rows of another URL (one that merely starts with the same text), another reader and the OpenRouter catalog;
// a provider with no URL of its own forgets every endpoint row.
// @subject packages/inference/src/roles/catalog-mirrors.ts
// @subject packages/inference/src/roles/runtime-reads.ts
import { BUILTIN_PROVIDERS } from "@orb/contracts/inference";
import { CATALOG_SETTINGS_PREFIX } from "@orb/contracts/settings";
import { settings } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const FIXED_URL_PROVIDER = "nanogpt";
const OPEN_URL_PROVIDER = "custom-openai";
const SNAPSHOT_AT = 1;
const ENDPOINT_ROWS = `${CATALOG_SETTINGS_PREFIX}endpoint:`;
const OPENROUTER_ROW = `${CATALOG_SETTINGS_PREFIX}openrouter`;

function builtinRow(providerId: string): (typeof BUILTIN_PROVIDERS)[number] {
  const row = BUILTIN_PROVIDERS.find((provider) => provider.id === providerId);
  if (row === undefined) {
    throw new Error(`no built-in ${providerId} row`);
  }
  return row;
}

type Root = Awaited<ReturnType<typeof createServerHarness>>;

/** The stored catalog snapshot keys, in key order. */
async function catalogKeys(root: Root): Promise<string[]> {
  const rows = await root.db.select({ key: settings.key }).from(settings);
  return rows
    .map(({ key }) => key)
    .filter((key) => key.startsWith(CATALOG_SETTINGS_PREFIX))
    .toSorted();
}

/** Store rows as the catalog port stores a snapshot: a key and opaque text. */
async function plant(root: Root, keys: readonly string[]): Promise<void> {
  await root.db.insert(settings).values(keys.map((key) => ({ key, value: "snapshot", updatedAt: SNAPSHOT_AT })));
}

test("refreshing a fixed-URL provider deletes the rows under its URL and its proxy upstreams, and keeps every other URL's and kind's", async () => {
  const { id: providerId, baseUrl: base } = builtinRow(FIXED_URL_PROVIDER);
  if (base === undefined) {
    throw new Error(`the built-in ${providerId} row carries no baseUrl`);
  }
  await using root = await createServerHarness();
  // A proxy serves each model's own server under its root: the URL without its trailing `/v1`.
  const doomed = [
    `${ENDPOINT_ROWS}${base}#list`,
    `${ENDPOINT_ROWS}${base}#detect2`,
    `${ENDPOINT_ROWS}https://api.nano-gpt.com/api/upstream/some-model/v1#detect2`,
  ];
  const kept = [`${ENDPOINT_ROWS}${base}.example#list`, `${ENDPOINT_ROWS}https://other.example#list`, OPENROUTER_ROW];
  await plant(root, [...doomed, ...kept]);
  expect(await catalogKeys(root)).toEqual([...doomed, ...kept].toSorted());

  expect(await root.services.connection.refreshCatalog({ providerId })).toEqual({ state: "cleared" });

  expect(await catalogKeys(root)).toEqual(kept.toSorted());
});

test("refreshing a provider with no URL of its own deletes every endpoint row, and keeps the OpenRouter catalog's", async () => {
  await using root = await createServerHarness();
  const endpoints = [`${ENDPOINT_ROWS}http://box.test:8080/v1#list`, `${ENDPOINT_ROWS}https://other.example#detect2`];
  await plant(root, [...endpoints, OPENROUTER_ROW]);

  expect(await root.services.connection.refreshCatalog({ providerId: builtinRow(OPEN_URL_PROVIDER).id })).toEqual({ state: "cleared" });

  expect(await catalogKeys(root)).toEqual([OPENROUTER_ROW]);
});
