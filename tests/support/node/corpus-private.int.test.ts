// @subject tests/support/node/corpus.ts
// Intrinsic wall time: private intake runs every corpus producer against a copied, migrated database, the same capture a publish
// performs (measured 32 s alone, load 8), so this one case cannot be split below it. Output admission lives in corpus-private-admission.
import { spawn } from "node:child_process";
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { createCharacterSchema } from "@orb/contracts/character";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, DEFAULT_USER_HANDLE_KEY, OWNER_HANDLES_KEY } from "@orb/contracts/identity";
import { THEME_CHAT_STYLES } from "@orb/contracts/theme";
import type { Db } from "@orb/db";
import { createDb, localPath, pendingMigrations, runMigrations, users } from "@orb/db";
import { brandedId, createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { resolveDataLayout } from "@orb/server/foundation/data-layout";
import { createCas } from "@orb/server/infra/storage/cas";
import { budget } from "@orb/tooling/floor/host/load-budget";
import { spawnNicedTranscript } from "@orb/tooling/floor/process/proc";
import { inheritedProcessEnv } from "@orb/tooling/floor/process/process-env";
import { LONG_TEST_TIMEOUT_BASE_MS } from "@orb/tooling/floor/testing/test-tags";
import { getTableColumns, getTableName, sql } from "drizzle-orm";
import { z } from "zod";
import { createSeededIds } from "../iso/ids.ts";
import { present } from "../iso/non-empty.ts";
import { cloneCorpusFixture, createCorpusCapsule, loadCorpusFixture, prepareCorpusFixture, publishCorpusFixture } from "./corpus.ts";
import { CORPUS_PLUGIN_MANIFEST } from "./corpus-plugin.ts";
import { createCorpusRecipe } from "./corpus-recipe.ts";
import { ownFileDb, SHIPPED_MIGRATIONS } from "./db.ts";
import { createTestEnv } from "./env.ts";
import { makeAssetBytes } from "./factories/asset.ts";
import { makePluginBundle } from "./factories/plugin.ts";
import type { UserRow } from "./factories/rows.ts";
import { capturePluginRows, makeUser, seedUser } from "./factories/rows.ts";
import { expect, test } from "./fixtures.ts";
import { createServerHarness } from "./server.ts";
import { createTestLogger } from "./test-logger.ts";

// Private admission refuses a CI environment; these tests run in CI, so they hand it an environment without those flags.
const LOCAL_ENVIRONMENT = inheritedProcessEnv({ ["CI"]: undefined, ["GITHUB_ACTIONS"]: undefined });

test("private intake retains the existing singleton owner and nonempty content instead of capturing a fresh replacement graph", {
  tags: "slow",
  timeout: 180_000,
}, async () => {
  const parent = await mkdtemp(join(tmpdir(), "orb-private-corpus-control-"));
  await using ownership = new AsyncDisposableStack();
  ownership.defer(() => rm(parent, { recursive: true, force: true }));
  const layout = resolveDataLayout({ ["DATA_DIR"]: join(parent, "source") });
  const ids = createSeededIds(100_000);
  let original: Awaited<ReturnType<typeof seedUser>>;
  let retainedPlugin: Awaited<ReturnType<typeof capturePluginRows>>;
  let companion: Awaited<ReturnType<typeof createServerHarness>>["ownerId"];
  let cardId: Awaited<ReturnType<Awaited<ReturnType<typeof createServerHarness>>["services"]["character"]["create"]>>["id"];
  let assetHash: string;
  let assetBytes: Uint8Array;
  {
    await using held = ownFileDb(await createDb(layout.databaseUrl));
    const db = held.db;
    const source = createIdSource(ids.next);
    await runMigrations(db, SHIPPED_MIGRATIONS);
    original = await seedUser(
      db,
      {
        handle: brandedId("Handle").parse("retained-owner"),
        externalId: brandedId("ExternalId").parse("synthetic-retained-subject"),
        role: "owner",
      },
      source,
    );
    await using root = await createServerHarness({
      db,
      startJobs: false,
      pluginSpawn: spawn,
      ownerId: original.id,
      ids,
      env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "deny" },
      rolePolicyConfig: { [DEFAULT_USER_HANDLE_KEY]: original.handle, [OWNER_HANDLES_KEY]: createTestEnv().DEFAULT_USER_HANDLE },
      casDir: layout.assets,
      variantDir: layout.variants,
      importStagingDir: layout.importStaging,
      temporaryParentDir: parent,
    });
    companion = (await seedUser(db, { handle: brandedId("Handle").parse("companion"), role: "user" }, source)).id;
    const principal = await root.principalFor(original.id);
    const installed = await root.services.plugin.install({
      caller: principal,
      bundle: makePluginBundle(
        { ...CORPUS_PLUGIN_MANIFEST, id: "retained-plugin" },
        'orb.host(1).storage.set("retained", "original synthetic state");',
        root.clock.now(),
      ),
      grant: ["storage.kv"],
    });
    await root.services.plugin.setEnabled({ caller: principal, pluginId: installed.id, enabled: true });
    retainedPlugin = await capturePluginRows(db, original.id, installed.id);

    const card = await root.services.character.create({
      principal,
      input: createCharacterSchema.parse({ handle: "retained-private-card", name: "Retained fixture", description: "Original synthetic content" }),
    });
    cardId = card.id;
    assetBytes = makeAssetBytes(source.typeId(ID_PREFIX.asset));
    const asset = await root.app.assets.store({ automationDepth: 0, principal, bytes: assetBytes, mime: "image/png", kind: "gallery" });
    assetHash = asset.hash;
  }
  const database = localPath(layout.databaseUrl);
  if (database === undefined) {
    throw new Error("private fixture source must be local");
  }
  const originalBytes = await readFile(database);
  const intakeParent = join(parent, "intake");
  await mkdir(intakeParent, { mode: 0o700 });
  const { options } = await createCorpusRecipe(parent);
  const intake = {
    ...options,
    directory: join(intakeParent, "working"),
    privateSourceDirectory: layout.root,
    environment: LOCAL_ENVIRONMENT,
    temporaryDirectory: parent,
  };
  const capsule = ownership.use(await createCorpusCapsule(intake));
  expect(capsule.wire.reads["sessions.me"][0]?.output).toEqual({ userId: original.id, handle: original.handle, globalRole: "owner" });
  expect(capsule.wire.reads["character.list"][0]?.output.items.map(({ id }) => id)).toContain(cardId);
  expect(capsule.wire.reads["chat.getChat"]).toHaveLength(2);
  expect(Buffer.from(await createCas(capsule.layout.assets, createTestLogger()).read(original.id, assetHash)).equals(Buffer.from(assetBytes))).toBe(true);
  {
    await using held = ownFileDb(await createDb(capsule.layout.databaseUrl));
    const capturedDb = held.db;
    const copiedPlugin = await capturePluginRows(capturedDb, original.id, retainedPlugin.plugin.id);
    expect(copiedPlugin.plugin).toEqual({ ...retainedPlugin.plugin, status: "disabled", lastError: null, updatedAt: copiedPlugin.plugin.updatedAt });
    expect(copiedPlugin.assets).toEqual(retainedPlugin.assets);
    expect(copiedPlugin.kv).toEqual(retainedPlugin.kv);
    const accounts = await capturedDb.select({ id: users.id, handle: users.handle, role: users.role, externalId: users.externalId }).from(users);
    expect(accounts.find(({ id }) => id === original.id)).toEqual({
      id: original.id,
      handle: original.handle,
      role: original.role,
      externalId: original.externalId,
    });
    expect(accounts.find(({ id }) => id === companion)).toMatchObject({ id: companion, handle: "companion", role: "user", externalId: null });
    expect(present(capsule.wire.memberIdentities).sharedMember.viewer.userId).not.toBe(companion);
  }
  await expect(publishCorpusFixture(capsule, join(parent, "portable-refused"))).rejects.toThrow("Private corpus cannot enter portable publication");
  const fixture = ownership.use(await prepareCorpusFixture(capsule, join(intakeParent, "prepared"), LOCAL_ENVIRONMENT));
  expect(loadCorpusFixture(fixture.layout.root, LOCAL_ENVIRONMENT).privateParent).toBe(intakeParent);
  const clone = ownership.use(
    await cloneCorpusFixture(loadCorpusFixture(fixture.layout.root, LOCAL_ENVIRONMENT), join(intakeParent, "consumer"), LOCAL_ENVIRONMENT),
  );
  expect(clone.privateParent).toBe(intakeParent);
  expect(clone.wire).toEqual(capsule.wire);
  await expect(
    Reflect.apply(publishCorpusFixture, undefined, [loadCorpusFixture(clone.layout.root, LOCAL_ENVIRONMENT), join(parent, "portable-reloaded-refused")]),
  ).rejects.toThrow("Private corpus cannot enter portable publication");
  await expect(cloneCorpusFixture(clone, join(tmpdir(), "private-corpus-escaped"), LOCAL_ENVIRONMENT)).rejects.toThrow("private parent");
  const command = [
    "--config.verify-deps-before-run=false",
    "exec",
    "node",
    "scripts/corpus-fixture.ts",
    "matrix",
    fixture.layout.root,
    "--list",
    `--project=corpus-local-desktop-${THEME_CHAT_STYLES[0]}`,
  ];
  const env = inheritedProcessEnv({
    ["npm_config_verify_deps_before_run"]: "false",
    ["PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN"]: "false",
    ["CORPUS_PRIVATE_RUN_ROOT"]: undefined,
    ["CI"]: undefined,
    ["GITHUB_ACTIONS"]: undefined,
  });
  const unsafeNetwork = await spawnNicedTranscript("pnpm", command, { cwd: process.cwd(), env, timeoutMs: budget(LONG_TEST_TIMEOUT_BASE_MS) });
  expect(unsafeNetwork.code, unsafeNetwork.transcript).not.toBe(0);
  expect(unsafeNetwork.transcript).toContain("isolated loopback-only network namespace");
  await expect(cloneCorpusFixture(clone, join(intakeParent, "ci-refused"), { ...LOCAL_ENVIRONMENT, ["CI"]: "true" })).rejects.toThrow("local-only");
  await writeFile(join(clone.layout.root, "corpus.json"), '{"synthetic-private-field":"not-public-diagnostics"}');
  expect(() => loadCorpusFixture(clone.layout.root, LOCAL_ENVIRONMENT)).toThrow(/^Private corpus wire is malformed$/u);
  expect((await readFile(database)).equals(originalBytes)).toBe(true);
  let unfinished: Awaited<ReturnType<Awaited<ReturnType<typeof createServerHarness>>["services"]["workloads"]["start"]>>;
  {
    await using held = ownFileDb(await createDb(layout.databaseUrl));
    const queuedSource = held.db;
    await runMigrations(queuedSource, SHIPPED_MIGRATIONS);
    await using root = await createServerHarness({
      db: queuedSource,
      startJobs: false,
      ownerId: original.id,
      ids,
      env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "deny" },
      rolePolicyConfig: { [DEFAULT_USER_HANDLE_KEY]: original.handle, [OWNER_HANDLES_KEY]: createTestEnv().DEFAULT_USER_HANDLE },
      casDir: layout.assets,
      variantDir: layout.variants,
      importStagingDir: layout.importStaging,
      temporaryParentDir: parent,
    });
    unfinished = await root.services.workloads.start({
      caller: await root.principalFor(original.id),
      ownerId: original.id,
      mode: "bulk",
      input: { kind: "compute-cooccurrence", params: {} },
    });
  }
  const beforeQueuedRefusal = await readFile(database);
  const queuedDirectory = join(intakeParent, "refused-queued-source");
  await expect(createCorpusCapsule({ ...intake, directory: queuedDirectory })).rejects.toThrow('"activeWorkloads":1');
  await expect(access(queuedDirectory)).rejects.toMatchObject({ code: "ENOENT" });
  expect((await readFile(database)).equals(beforeQueuedRefusal)).toBe(true);
  {
    await using held = ownFileDb(await createDb(layout.databaseUrl));
    const futureSource = held.db;
    await using root = await createServerHarness({
      db: futureSource,
      startJobs: false,
      ownerId: original.id,
      ids,
      env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "deny" },
      rolePolicyConfig: { [DEFAULT_USER_HANDLE_KEY]: original.handle, [OWNER_HANDLES_KEY]: createTestEnv().DEFAULT_USER_HANDLE },
      casDir: layout.assets,
      variantDir: layout.variants,
      importStagingDir: layout.importStaging,
      temporaryParentDir: parent,
    });
    const principal = await root.principalFor(original.id);
    await root.services.workloads.cancel({ caller: principal, id: unfinished.id });
    await root.services.workloads.createSchedule({
      caller: principal,
      ownerId: original.id,
      mode: "singular",
      cadence: "daily",
      input: { kind: "reconcile-stats", params: {} },
    });
  }
  const beforeRefusal = await readFile(database);
  const failedDirectory = join(intakeParent, "refused-scheduled-source");
  await expect(createCorpusCapsule({ ...intake, directory: failedDirectory })).rejects.toThrow("copied enabled schedules");
  await expect(access(failedDirectory)).rejects.toMatchObject({ code: "ENOENT" });
  expect((await readFile(database)).equals(beforeRefusal)).toBe(true);
});

interface TableColumn {
  readonly name: string;
  readonly type: string;
  readonly notNull: number;
  readonly defaultValue: string | null;
}

// What a column the shipped schema no longer maps holds when the older schema refuses it NULL and gives it no default.
const DECLARED_TYPE_ZERO: Readonly<Record<string, string | number>> = { integer: 0, text: "" };

async function usersColumns(db: Db): Promise<readonly TableColumn[]> {
  return await db.all<TableColumn>(sql`SELECT name, type, "notnull" AS "notNull", dflt_value AS "defaultValue" FROM pragma_table_info(${getTableName(users)})`);
}

/** Insert `row` into a users table one migration behind the shipped schema, spelled from that database's own columns: each
 *  column the shipped schema maps carries the row's driver value, and one only the older schema holds carries its type's zero. */
async function seedLaggingUser(db: Db, row: UserRow): Promise<void> {
  const mapped = new Map(Object.entries(getTableColumns(users)).map(([key, column]) => [column.name, { key, column }]));
  const values = new Map<string, unknown>(Object.entries(row));
  const written = (await usersColumns(db)).flatMap((info) => {
    const shipped = mapped.get(info.name);
    if (shipped !== undefined) {
      const value = values.get(shipped.key);
      return value === undefined ? [] : [{ name: info.name, value: value === null ? null : shipped.column.mapToDriverValue(value) }];
    }
    if (info.notNull === 0 || info.defaultValue !== null) {
      return [];
    }
    const zero = DECLARED_TYPE_ZERO[info.type.toLowerCase()];
    if (zero === undefined) {
      throw new Error(`no zero for the older users column ${info.name} of type ${info.type}`);
    }
    return [{ name: info.name, value: zero }];
  });
  await db.run(
    sql`INSERT INTO ${users} (${sql.join(
      written.map(({ name }) => sql.identifier(name)),
      sql`, `,
    )}) VALUES (${sql.join(
      written.map(({ value }) => sql`${value}`),
      sql`, `,
    )})`,
  );
}

const columnNames = (columns: readonly TableColumn[]): readonly string[] => columns.map((column) => column.name).toSorted();

// The lagging source holds only a directly seeded owner: no production service can run on a schema behind the shipped chain.
test("private intake applies a pending migration to its copy and leaves the source behind", { tags: "slow", timeout: 180_000 }, async () => {
  const parent = await mkdtemp(join(tmpdir(), "orb-private-corpus-lag-"));
  await using ownership = new AsyncDisposableStack();
  ownership.defer(() => rm(parent, { recursive: true, force: true }));
  const layout = resolveDataLayout({ ["DATA_DIR"]: join(parent, "source") });
  const olderMigrations = join(parent, "older-migrations");
  await cp(SHIPPED_MIGRATIONS, olderMigrations, { recursive: true });
  const journalPath = join(olderMigrations, "meta/_journal.json");
  const journal = z
    .object({ entries: z.array(z.json()) })
    .loose()
    .parse(JSON.parse(await readFile(journalPath, "utf8")));
  await writeFile(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, -1) }));
  const owner = makeUser({ handle: brandedId("Handle").parse("lagging-owner"), role: "owner" }, createIdSource(createSeededIds(100_000).next));
  let laggingColumns: readonly string[];
  {
    await using held = ownFileDb(await createDb(layout.databaseUrl));
    await runMigrations(held.db, olderMigrations);
    await seedLaggingUser(held.db, owner);
    laggingColumns = columnNames(await usersColumns(held.db));
    expect(await pendingMigrations(held.db, SHIPPED_MIGRATIONS)).toHaveLength(1);
  }
  const shippedColumns = Object.values(getTableColumns(users))
    .map((column) => column.name)
    .toSorted();
  const intakeParent = join(parent, "intake");
  await mkdir(intakeParent, { mode: 0o700 });
  const { options } = await createCorpusRecipe(parent);
  const capsule = ownership.use(
    await createCorpusCapsule({
      ...options,
      directory: join(intakeParent, "working"),
      privateSourceDirectory: layout.root,
      environment: LOCAL_ENVIRONMENT,
      temporaryDirectory: parent,
    }),
  );
  expect(capsule.wire.reads["sessions.me"][0]?.output).toMatchObject({ userId: owner.id });
  {
    await using captured = ownFileDb(await createDb(capsule.layout.databaseUrl));
    expect(await pendingMigrations(captured.db, SHIPPED_MIGRATIONS)).toEqual([]);
    expect(columnNames(await usersColumns(captured.db))).toEqual(shippedColumns);
  }
  await using source = ownFileDb(await createDb(layout.databaseUrl));
  expect(await pendingMigrations(source.db, SHIPPED_MIGRATIONS)).toHaveLength(1);
  expect(columnNames(await usersColumns(source.db))).toEqual(laggingColumns);
});
