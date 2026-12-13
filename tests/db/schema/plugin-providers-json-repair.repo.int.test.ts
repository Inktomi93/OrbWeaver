// SQLite 3.54.1 drops the JSON subtype from a scalar subquery's result, so 0007_retire-agent-task stores a plugin
// manifest's `providers` as a JSON string when it runs under it. The repair turns that string back into the array and
// leaves an array and a manifest without providers as they are; a second pass changes nothing.
// Red: without the repair, the chain run under SQLite 3.54.1 reads `providers` back as a string.
// @subject packages/db/src/migrations/0067_plugin-providers-json-repair.sql

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PLUGIN_PROVIDER_ID_PREFIX, RETIRED_TASKS } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY } from "@orb/contracts/plugin";
import type { Db } from "@orb/db";
import { createDb, runMigrations } from "@orb/db";
import type { IdSource, PluginId, UserId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

const REPAIR = fileURLToPath(new URL("../../../packages/db/src/migrations/0067_plugin-providers-json-repair.sql", import.meta.url));
const RETIRING_MIGRATION = "0007_retire-agent-task";
const STATEMENT_BREAKPOINT = "--> statement-breakpoint";
const PROVIDER = {
  id: `${PLUGIN_PROVIDER_ID_PREFIX}acme/text`,
  label: "Acme text",
  wire: "openai-compat",
  dialect: "openai-compatible",
  auth: "endpoint",
  apis: ["chat-completions"],
  serves: ["chat", "summarize"],
  catalog: "url",
  metered: false,
};

const manifest = (slug: string, providers?: unknown): Record<string, unknown> => ({
  id: slug,
  name: slug,
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  description: "A stored install.",
  capabilities: ["storage.kv"],
  ...(providers === undefined ? {} : { providers }),
});

// The database, id source and owner one case seeds its installs with, and the chain point its tables stand at.
interface Seat {
  readonly db: Db;
  readonly ids: IdSource;
  readonly owner: UserId;
  readonly chain: "before-retiring" | "shipped";
}

async function seedPlugin({ db, ids, owner, chain }: Seat, slug: string, stored: Record<string, unknown>): Promise<PluginId> {
  const bundle = ids.typeId(ID_PREFIX.asset);
  const plugin: PluginId = ids.typeId(ID_PREFIX.plugin);
  const hash = `${slug}-hash`;
  // A later migration drops the asset `kind` column and adds the `uploaded_at` stamp.
  await db.run(
    chain === "before-retiring"
      ? sql`insert into assets (id, owner_id, kind, mime, size, hash) values (${bundle}, ${owner}, 'plugin', 'application/zip', 1, ${hash})`
      : sql`insert into assets (id, owner_id, mime, size, hash, uploaded_at) values (${bundle}, ${owner}, 'application/zip', 1, ${hash}, 1)`,
  );
  await db.run(sql`insert into plugins (id, owner_id, slug, name, version, manifest, bundle_asset_id, granted_capabilities, status, origin, installed_at, updated_at)
    values (${plugin}, ${owner}, ${slug}, ${slug}, '1.0.0', ${JSON.stringify(stored)}, ${bundle}, '["storage.kv"]', 'enabled', 'upload', 1, 1)`);
  return plugin;
}

async function storedManifest(db: Db, id: PluginId): Promise<string> {
  return present(await db.get<{ readonly manifest: string }>(sql`select manifest from plugins where id = ${id}`)).manifest;
}

async function repair(db: Db): Promise<void> {
  for (const statement of readFileSync(REPAIR, "utf8").split(STATEMENT_BREAKPOINT)) {
    await db.run(sql.raw(statement));
  }
}

test("a providers list stored as a JSON string reads back as the array, and every other manifest keeps its bytes", async () => {
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, SHIPPED_MIGRATIONS);
  const ids = createIdSource(createSeededIds().next);
  const seat: Seat = { db, ids, owner: (await seedPriorUser(db, ids)).id, chain: "shipped" };
  // The string is the exact shape 0007 writes under SQLite 3.54.1: the serialized list as one JSON string value.
  const stringified = await seedPlugin(seat, "stringified", manifest("stringified", JSON.stringify([PROVIDER])));
  const untouched = [await seedPlugin(seat, "listed", manifest("listed", [PROVIDER])), await seedPlugin(seat, "bare", manifest("bare"))];
  const before = await Promise.all(untouched.map(async (id) => await storedManifest(db, id)));

  await repair(db);

  expect(JSON.parse(await storedManifest(db, stringified))).toStrictEqual(manifest("stringified", [PROVIDER]));
  expect(await Promise.all(untouched.map(async (id) => await storedManifest(db, id)))).toStrictEqual(before);
  const repaired = await storedManifest(db, stringified);
  await repair(db);
  expect(await storedManifest(db, stringified)).toBe(repaired);
});

test("a manifest the retiring migration rewrote holds its providers as an array once the repair has run", async () => {
  await using previous = await migrationsBefore(RETIRING_MIGRATION);
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, previous.path);
  const ids = createIdSource(createSeededIds().next);
  const seat: Seat = { db, ids, owner: (await seedPriorUser(db, ids)).id, chain: "before-retiring" };
  const retiring = { ...PROVIDER, serves: ["chat", ...RETIRED_TASKS, "summarize"] };
  const plugin = await seedPlugin(seat, "acme", manifest("acme", [retiring]));

  // The shipped chain carries the repair after the retiring migration.
  await runMigrations(db, SHIPPED_MIGRATIONS);

  expect(JSON.parse(await storedManifest(db, plugin))).toStrictEqual(manifest("acme", [PROVIDER]));
});
