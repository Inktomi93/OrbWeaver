// A plugin provider claim stored before one of its tasks retired keeps holding its id for its owner (D265). Migration 0007
// strips the task from the stored row under its hash and migration 0046 rebuilds the flat columns into routes; the boot
// rehash moves the row and every claim on it, tombstones included, so a changed definition is still refused and the
// owner's same definition re-claims.
// @subject packages/server/src/domain/connection/persistence/provider-rows.ts

import { spawn } from "node:child_process";
import type { Task } from "@orb/contracts/inference";
import { PLUGIN_PROVIDER_ID_PREFIX, RETIRED_TASKS } from "@orb/contracts/inference";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { createDb, pluginProviderClaims, runMigrations } from "@orb/db";
import { rehashProviderDefinitionsOnBoot } from "@orb/server/entry/boot";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makePluginBundle, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { bootGrantFor } from "@orb/testkit/node/helpers";
import { sql } from "drizzle-orm";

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
