// A plugin provider claim stored before its definition's bytes changed keeps holding its id for its owner (D265).
// Migration 0007 strips a retired task from the stored row under its hash, and migration 0046 rebuilds the flat columns
// into routes; the boot rehash moves the row and every claim on it, tombstones included, so a changed definition is still
// refused and the owner's same definition re-claims. A row stored before 0046 reads back, rehashes and re-claims as the
// same definition its flat manifest parses to, feature leaves of both levels included.
// @subject packages/server/src/domain/connection/persistence/provider-rows.ts

import { spawn } from "node:child_process";
import type { ProviderDefInput, Task } from "@orb/contracts/inference";
import { PLUGIN_PROVIDER_ID_PREFIX, providerDefSchema, RETIRED_TASKS } from "@orb/contracts/inference";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { Db } from "@orb/db";
import { createDb, pluginProviderClaims, providerRows, runMigrations } from "@orb/db";
import { createIdSource } from "@orb/kit/ids";
import { rehashProviderDefinitionsOnBoot } from "@orb/server/entry/boot";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makePluginBundle, migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { bootGrantFor } from "@orb/testkit/node/helpers";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { eq, sql } from "drizzle-orm";

/** The authored flat spelling of a row: the arm of {@link ProviderDefInput} that names one wire. */
type ProviderDefFlatInput = Extract<ProviderDefInput, { readonly wire: unknown }>;

// Each enable starts the real sandbox child process, which outlasts the default test budget.
const PLUGIN_LIFECYCLE_TIMEOUT_MS = 30_000;
const PLUGIN = "acme-plugin";
const PROVIDER = `${PLUGIN_PROVIDER_ID_PREFIX}${PLUGIN}/sdk`;
const STORED_HASH = "hash-before-retirement";
const SERVES: Task[] = ["chat", "summarize"];
const STORED_SERVES = ["chat", ...RETIRED_TASKS, "summarize"];

const manifestLabelled = (label: string): PluginManifest =>
  pluginManifestSchema.parse({
    id: PLUGIN,
    name: "Acme",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Serves one subscription provider.",
    capabilities: ["storage.kv"],
    providers: [{ id: PROVIDER, label, wire: "agent-sdk", auth: "oauthToken", apis: ["agent-sdk"], serves: SERVES, catalog: "url", metered: false }],
  });

interface Installed {
  readonly pluginId: Awaited<ReturnType<ServerTestHarness["services"]["plugin"]["install"]>>["id"];
  readonly status: string;
}

async function installLabelled(root: ServerTestHarness, label: string): Promise<Installed> {
  const caller = await root.principalFor(root.ownerId);
  const manifest = manifestLabelled(label);
  const installed = await root.services.plugin.install({ caller, bundle: makePluginBundle(manifest, "orb.host(1);", root.clock.now()), grant: [] });
  const outcome = await root.services.plugin.setGrant({ caller, pluginId: installed.id, grant: manifest.capabilities, acknowledgedNetHosts: [], enable: true });
  return { pluginId: installed.id, status: outcome.view.status };
}

test("a tombstone stored before its task retired still refuses a changed definition, and the same definition re-claims", {
  timeout: PLUGIN_LIFECYCLE_TIMEOUT_MS,
}, async () => {
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  // The whole shipped chain: the row is planted in the shape it ends with, and the read-back preprocess is what drops
  // a task retired since. `migrationsHolding` cannot be used here any more — 0046 rewrites `provider_rows`, and the
  // harness now refuses to hold a migration a later one rewrites.
  await runMigrations(db, SHIPPED_MIGRATIONS);
  await using root = await createServerHarness({ db, startJobs: false, pluginSpawn: spawn });
  await db.run(
    sql`insert into provider_rows (id, label, auth, catalog, metered, routes, definition_hash, origin_kind)
    values (${PROVIDER}, 'Acme SDK', 'oauthToken', 'url', 0, ${JSON.stringify([{ wire: "agent-sdk", apis: ["agent-sdk"], serves: STORED_SERVES }])}, ${STORED_HASH}, 'plugin')`,
  );
  await db.run(
    sql`insert into plugin_provider_claims (owner_id, provider_id, definition_hash, plugin_id) values (${root.ownerId}, ${PROVIDER}, ${STORED_HASH}, null)`,
  );

  const rehash = (): Promise<number> => rehashProviderDefinitionsOnBoot({ db: bootGrantFor(db), logger: root.logger });
  const moved = await rehash();
  const claimsAfterBoot = await db.select().from(pluginProviderClaims);

  const changed = await installLabelled(root, "Other Acme SDK");
  expect(changed.status).not.toBe("enabled");
  expect(root.app.runtime.providers.registry.get(PROVIDER, root.ownerId)).toBeUndefined();
  expect(await db.select().from(pluginProviderClaims)).toEqual(claimsAfterBoot);

  await root.services.plugin.uninstall({ caller: await root.principalFor(root.ownerId), pluginId: changed.pluginId });
  expect((await installLabelled(root, "Acme SDK")).status).toBe("enabled");
  expect(root.app.runtime.providers.registry.get(PROVIDER, root.ownerId)?.routes[0]?.serves).toEqual(SERVES);

  // The one stale definition moved once, with the owner's tombstone on it; a later boot moves nothing.
  expect(moved).toBe(1);
  expect(await rehash()).toBe(0);
  expect(claimsAfterBoot).toHaveLength(1);
  expect(claimsAfterBoot[0]).toMatchObject({ ownerId: root.ownerId, providerId: PROVIDER, pluginId: null });
  expect(present(claimsAfterBoot[0]).definitionHash).not.toBe(STORED_HASH);
});

const ROUTES_MIGRATION = "0046_routes-on-provider-rows";
const LLAMA_PLUGIN = "llama-plugin";
const ENDPOINT = {
  wire: "openai-compat",
  dialect: "openai-compatible",
  auth: "endpoint",
  apis: ["chat-completions"],
  catalog: "url",
  metered: false,
} satisfies Omit<ProviderDefFlatInput, "id" | "label">;
// Each definition states its feature leaves in one combined block, as every row stored before 0046 did.
const PLUGIN_BOTH_LEVELS = {
  ...ENDPOINT,
  id: `${PLUGIN_PROVIDER_ID_PREFIX}${LLAMA_PLUGIN}/llama`,
  label: "Llama",
  features: { modelInfoApi: "llama-cpp", requestTimeoutMs: 60_000, tokenizeApi: "llama-cpp", prefill: "continue-final-message" },
} satisfies ProviderDefFlatInput;
const PLUGIN_ROUTE_ONLY = {
  ...ENDPOINT,
  id: `${PLUGIN_PROVIDER_ID_PREFIX}${LLAMA_PLUGIN}/vllm`,
  label: "vLLM",
  features: { tokenizeApi: "vllm" },
} satisfies ProviderDefFlatInput;
const ADMIN_BOTH_LEVELS = {
  ...ENDPOINT,
  id: "lab-llama",
  label: "Lab llama",
  features: { modelInfoApi: "llama-cpp", tokenizeApi: "llama-cpp", effort: "none" },
} satisfies ProviderDefFlatInput;
const ADMIN_SERVER_ONLY = { ...ENDPOINT, id: "lab-ollama", label: "Lab ollama", features: { modelInfoApi: "ollama" } } satisfies ProviderDefFlatInput;

const llamaManifest: PluginManifest = pluginManifestSchema.parse({
  id: LLAMA_PLUGIN,
  name: "Llama",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  description: "Serves two local servers.",
  capabilities: ["storage.kv"],
  providers: [PLUGIN_BOTH_LEVELS, PLUGIN_ROUTE_ONLY],
});

/** One row in the columns the table held before 0046: one wire, one api set and one combined feature block. */
async function plantFlatRow(
  db: Db,
  planted: { readonly row: ProviderDefFlatInput; readonly hash: string; readonly origin: "plugin" | "admin" },
): Promise<void> {
  const { row, hash, origin } = planted;
  await db.run(
    sql`insert into provider_rows (id, label, wire, dialect, auth, apis, catalog, metered, features, definition_hash, origin_kind, created_at)
    values (${row.id}, ${row.label}, ${row.wire}, ${row.dialect ?? null}, ${row.auth}, ${JSON.stringify(row.apis)}, ${row.catalog}, ${row.metered ? 1 : 0},
      ${row.features === undefined ? null : JSON.stringify(row.features)}, ${hash}, ${origin}, 1)`,
  );
}

test("a row stored before routes reads back, rehashes and re-claims as the definition its flat manifest parses to", {
  timeout: PLUGIN_LIFECYCLE_TIMEOUT_MS,
}, async () => {
  await using previous = await migrationsBefore(ROUTES_MIGRATION);
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, previous.path);
  const pluginRows = [
    { row: PLUGIN_BOTH_LEVELS, hash: "plugin-both-hash", origin: "plugin" },
    { row: PLUGIN_ROUTE_ONLY, hash: "plugin-route-hash", origin: "plugin" },
  ] as const;
  const adminRows = [
    { row: ADMIN_BOTH_LEVELS, hash: "admin-both-hash", origin: "admin" },
    { row: ADMIN_SERVER_ONLY, hash: "admin-server-hash", origin: "admin" },
  ] as const;
  for (const planted of [...pluginRows, ...adminRows]) {
    await plantFlatRow(db, planted);
  }
  // The owner's tombstones on the stored plugin definitions, so the boot's reap keeps them: a claim whose hash disagrees
  // with the reinstall refuses it.
  const ids = createSeededIds();
  const owner = await seedPriorUser(db, createIdSource(ids.next), { role: "owner" });
  for (const { row, hash } of pluginRows) {
    await db.run(sql`insert into plugin_provider_claims (owner_id, provider_id, definition_hash, plugin_id) values (${owner.id}, ${row.id}, ${hash}, null)`);
  }
  await runMigrations(db, SHIPPED_MIGRATIONS);
  await using root = await createServerHarness({ db, ownerId: owner.id, ids, startJobs: false, pluginSpawn: spawn });

  const registry = root.app.runtime.providers.registry;
  const adminBoth = providerDefSchema.parse(ADMIN_BOTH_LEVELS);
  const migratedAdmin = registry.get(adminBoth.id, root.ownerId);
  const rehash = (): Promise<number> => rehashProviderDefinitionsOnBoot({ db: bootGrantFor(db), logger: root.logger });
  const moved = await rehash();
  const claimsAfterBoot = await db.select().from(pluginProviderClaims);
  const caller = await root.principalFor(root.ownerId);
  const installed = await root.services.plugin.install({ caller, bundle: makePluginBundle(llamaManifest, "orb.host(1);", root.clock.now()), grant: [] });
  const outcome = await root.services.plugin.setGrant({
    caller,
    pluginId: installed.id,
    grant: llamaManifest.capabilities,
    acknowledgedNetHosts: [],
    enable: true,
  });

  // The owner's unchanged plugin activates on the claims the rehash moved, so the stored hash is the one activation
  // computes from the manifest, and the route serves its tokenizer.
  expect(outcome.view.status).toBe("enabled");
  // The migrated row read through the registry exactly as its flat spelling parses, leaves of both levels kept.
  expect(migratedAdmin).toEqual(adminBoth);
  expect(migratedAdmin?.features).toEqual({ modelInfoApi: "llama-cpp" });
  expect(migratedAdmin?.routes[0]?.features).toEqual({ tokenizeApi: "llama-cpp", effort: "none" });
  const llama = providerDefSchema.parse(PLUGIN_BOTH_LEVELS);
  expect(registry.get(llama.id, root.ownerId)?.routes[0]?.features).toEqual({ tokenizeApi: "llama-cpp", prefill: "continue-final-message" });
  const claims = await db.select().from(pluginProviderClaims);
  expect(claims.map(({ providerId, definitionHash, pluginId }) => ({ providerId, definitionHash, pluginId }))).toEqual(
    expect.arrayContaining(claimsAfterBoot.map(({ providerId, definitionHash }) => ({ providerId, definitionHash, pluginId: installed.id }))),
  );
  expect(claims).toHaveLength(pluginRows.length);
  expect(claimsAfterBoot.map(({ definitionHash }) => definitionHash)).not.toContain(pluginRows[0].hash);
  expect(moved).toBe(pluginRows.length + adminRows.length);
  expect(await rehash()).toBe(0);

  // The rehash rewrote each stored row as its canonical document: each leaf once, at its own level, and no empty level.
  const stored = await db.select({ features: providerRows.features, routes: providerRows.routes }).from(providerRows).where(eq(providerRows.id, adminBoth.id));
  expect(stored).toEqual([
    {
      features: { modelInfoApi: "llama-cpp" },
      routes: [{ wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"], features: { tokenizeApi: "llama-cpp", effort: "none" } }],
    },
  ]);
  const serverOnly = await db
    .select({ routes: providerRows.routes })
    .from(providerRows)
    .where(eq(providerRows.id, providerDefSchema.parse(ADMIN_SERVER_ONLY).id));
  expect(serverOnly).toEqual([{ routes: [{ wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] }] }]);
});
