// @subject packages/db/src/schema/chat.ts
import { cp, readdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertReferentialIntegrity, createDb, messages, messageVariants, runMigrations } from "@orb/db";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { runBootMigrations } from "@orb/server/entry/boot";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createTestLogger, migrationsBefore, migrationsThrough, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedMessageRow } from "@orb/testkit/node/rows";
import { eq, sql } from "drizzle-orm";

const MIGRATION = "0004_freeze-provenance";
const RECORD = [{ name: "roll", args: "1d1", value: "1" }];
// The stored variant rows exactly as the database holds them. A chain cut before a later variant column has none of it,
// so these cases read the table raw rather than through today's schema.
const STORED_VARIANTS = sql`select * from message_variants order by idx, id`;

test("the shipped database rejects incoherent provenance on insert, update and upsert and rolls back the batch", async () => {
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, SHIPPED_MIGRATIONS);
  // One id source for the seeded row and the colliding insert, so the insert's id cannot repeat a seeded one.
  const source = createIdSource(createSeededIds().next);
  const row = await seedMessageRow(db, { content: "Baked 1" }, source);
  for (const invalid of ["[]", "{}", "null", "not json"]) {
    await expect(db.run(sql`update message_variants set macro_freezes=${invalid} where id=${row.variantId}`)).rejects.toMatchObject({
      cause: { code: "SQLITE_CONSTRAINT" },
    });
  }
  await expect(db.update(messageVariants).set({ rawContent: row.content }).where(eq(messageVariants.id, row.variantId))).rejects.toMatchObject({
    cause: { code: "SQLITE_CONSTRAINT" },
  });
  // The insert states every column the shipped table requires, so only the raw-content check can refuse it; the control
  // below, the same insert with a distinct original, lands.
  const variantInsert = (id: string, rawContent: string): ReturnType<typeof db.run> =>
    db.run(
      sql`insert into message_variants(id,message_id,idx,content,raw_content,created_at) values(${id},${row.id},1,${"same"},${rawContent},${row.createdAt})`,
    );
  await expect(variantInsert(source.typeId(ID_PREFIX.messageVariant), "same")).rejects.toMatchObject({ cause: { code: "SQLITE_CONSTRAINT" } });
  const control = source.typeId(ID_PREFIX.messageVariant);
  await variantInsert(control, "a distinct original");
  await db.run(sql`delete from message_variants where id=${control}`);
  const before = await db.select().from(messageVariants);
  await expect(
    db.batch([
      db.update(messageVariants).set({ reasoning: "must roll back" }).where(eq(messageVariants.id, row.variantId)),
      db
        .insert(messageVariants)
        .values({ id: row.variantId, messageId: row.id, idx: 0, content: "new", createdAt: row.createdAt })
        .onConflictDoUpdate({
          target: messageVariants.id,
          set: { content: "same", rawContent: "same", macroFreezes: RECORD },
        }),
    ]),
  ).rejects.toMatchObject({ code: "SQLITE_CONSTRAINT" });
  expect(await db.select().from(messageVariants)).toEqual(before);
  await db.update(messageVariants).set({ rawContent: "Regex-only original", macroFreezes: null }).where(eq(messageVariants.id, row.variantId));
  expect(await db.select({ raw: messageVariants.rawContent, freezes: messageVariants.macroFreezes }).from(messageVariants)).toEqual([
    { raw: "Regex-only original", freezes: null },
  ]);
  await db.update(messageVariants).set({ rawContent: "Baked {{roll::1d1}}", macroFreezes: RECORD }).where(eq(messageVariants.id, row.variantId));
  await expect(assertReferentialIntegrity(db)).resolves.toBeUndefined();
});

test("the forward migration preserves coherent provenance and circular message selection byte-for-byte", async () => {
  await using previous = await migrationsBefore(MIGRATION);
  await using through = await migrationsThrough(MIGRATION);
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, previous.path);
  const row = await seedMessageRow(db, { content: "Baked 1" });
  await db.update(messageVariants).set({ rawContent: "Baked {{roll::1d1}}", macroFreezes: RECORD }).where(eq(messageVariants.id, row.variantId));
  const storedRecord = '[\n { "name": "roll", "args": "1d1", "value": "1" }\n]';
  await db.run(sql`update message_variants set macro_freezes=${storedRecord} where id=${row.variantId}`);
  const regex = await seedMessageRow(db, { chatId: row.chatId, seq: 2, content: "Regex result" });
  await db.update(messageVariants).set({ rawContent: "Regex original" }).where(eq(messageVariants.id, regex.variantId));
  await seedMessageRow(db, { chatId: row.chatId, seq: 3, content: "No provenance" });
  const stored = await db.all(STORED_VARIANTS);
  const slots = await db.select().from(messages).orderBy(messages.seq);
  const journal = await db.all(sql`select * from __drizzle_migrations`);
  await runMigrations(db, through.path);
  expect(await db.all(STORED_VARIANTS)).toEqual(stored);
  expect(await db.select().from(messages).orderBy(messages.seq)).toEqual(slots);
  await expect(assertReferentialIntegrity(db)).resolves.toBeUndefined();
  // The control that the migration ran: its journal entry landed, and its CHECK now refuses a raw copy of the content.
  expect(await db.all(sql`select * from __drizzle_migrations`)).toHaveLength(journal.length + 1);
  await expect(db.run(sql`update message_variants set raw_content=content where id=${row.variantId}`)).rejects.toMatchObject({
    cause: { code: "SQLITE_CONSTRAINT" },
  });
  await runMigrations(db, through.path);
  expect(await db.all(STORED_VARIANTS)).toEqual(stored);
});

test("an invalid existing row refuses the forward migration atomically without cleanup or advancing its journal", async () => {
  await using previous = await migrationsBefore(MIGRATION);
  await using through = await migrationsThrough(MIGRATION);
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, previous.path);
  const row = await seedMessageRow(db, { content: "same" });
  await db.update(messageVariants).set({ rawContent: "same" }).where(eq(messageVariants.id, row.variantId));
  const before = await db.all(STORED_VARIANTS);
  const journal = await db.all(sql`select * from __drizzle_migrations order by id`);
  await expect(runMigrations(db, through.path)).rejects.toMatchObject({ code: "SQLITE_CONSTRAINT" });
  expect(await db.all(STORED_VARIANTS)).toEqual(before);
  expect(await db.all(sql`select * from __drizzle_migrations order by id`)).toEqual(journal);
  expect(await db.get(sql`pragma foreign_keys`)).toEqual({ ["foreign_keys"]: 1 });
  await expect(assertReferentialIntegrity(db)).resolves.toBeUndefined();
});

test("production boot backs up a copied file database before the provenance rebuild and retains its canon", async ({ importStagingDir }) => {
  await using previous = await migrationsBefore(MIGRATION);
  await using through = await migrationsThrough(MIGRATION);
  const sourcePath = join(importStagingDir, "source.db");
  {
    using opened = ownDb(await createDb(pathToFileURL(sourcePath).href));
    const source = opened.db;
    await runMigrations(source, previous.path);
    const row = await seedMessageRow(source, { content: "Baked 1" });
    await source.update(messageVariants).set({ rawContent: "Baked {{roll::1d1}}", macroFreezes: RECORD }).where(eq(messageVariants.id, row.variantId));
  }
  const copyPath = join(importStagingDir, "copy.db");
  await cp(sourcePath, copyPath);
  const databaseUrl = pathToFileURL(copyPath).href;
  using opened = ownDb(await createDb(databaseUrl));
  const db = opened.db;
  const before = await db.all(STORED_VARIANTS);
  const backupDir = join(importStagingDir, "backups");
  await runBootMigrations({
    db,
    logger: createTestLogger(),
    databaseUrl,
    backupDir,
    migrationsFolder: through.path,
  });
  expect(await db.all(STORED_VARIANTS)).toEqual(before);
  await expect(assertReferentialIntegrity(db)).resolves.toBeUndefined();
  const backups = await readdir(backupDir);
  expect(backups).toHaveLength(1);
  const backup = backups[0];
  if (backup === undefined) {
    throw new Error("production boot omitted its required pre-migration backup");
  }
  using savedDb = ownDb(await createDb(pathToFileURL(join(backupDir, backup)).href));
  const saved = savedDb.db;
  expect(await saved.all(STORED_VARIANTS)).toEqual(before);
  // The backup precedes the new CHECK, rather than snapshotting the already-migrated copy.
  await saved.run(sql`update message_variants set raw_content=content`);
  await expect(db.run(sql`update message_variants set raw_content=content`)).rejects.toMatchObject({ cause: { code: "SQLITE_CONSTRAINT" } });
});
