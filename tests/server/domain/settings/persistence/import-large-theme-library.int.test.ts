// A theme backup holding more themes than one insert can bind restores whole into another library: every theme lands.
// The source library's themes are rows the product would take minutes to author through its doors, so they are written
// here; the backup file is the product's own export of them.
// @subject packages/server/src/domain/settings/persistence/theme-queries.ts

import type { PortableFile, PortableImportOutcome } from "@orb/contracts/portability";
import { themes } from "@orb/db";
import { chunkInsertRows } from "@orb/db/query";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { signedInBox } from "@orb/testkit/node/composed";
import { failOnExportNote } from "@orb/testkit/node/helpers";
import { eq } from "drizzle-orm";

// A theme row binds its 7 columns, so 4,700 themes in one insert bind 32,900 values, past SQLite's 32,766.
const THEME_COUNT = 4700;

function themeArm(root: ServerTestHarness): NonNullable<ReturnType<ServerTestHarness["app"]["portability"]["find"]>> {
  const descriptor = root.app.portability.find((entity) => entity.kind === "theme");
  if (descriptor === undefined) {
    throw new Error("production composition has no theme portability descriptor");
  }
  return descriptor;
}

async function ownedThemes(root: ServerTestHarness): Promise<number> {
  return (await root.db.select({ id: themes.id }).from(themes).where(eq(themes.ownerId, root.ownerId))).length;
}

test("a theme backup past one insert's bound variables restores every theme", { tags: ["slow"] }, async () => {
  await using source = await signedInBox();
  const at = source.clock.now();
  // Each theme carries its own css, so no two share a content key and none is reused as a repeat.
  const rows = Array.from({ length: THEME_COUNT }, (_, index) => ({
    id: source.idSource.typeId(ID_PREFIX.theme),
    ownerId: source.ownerId,
    name: `Lantern ${index}`,
    override: {},
    css: `/* lantern ${index} */`,
    createdAt: at,
    updatedAt: at,
  }));
  for (const chunk of chunkInsertRows(themes, rows)) {
    await source.db.insert(themes).values(chunk);
  }
  const files: PortableFile[] = [];
  for await (const file of themeArm(source).exportAll(source.ownerId, failOnExportNote)) {
    files.push(file);
  }
  await using target = await signedInBox();
  const before = await ownedThemes(target);

  const outcomes: PortableImportOutcome[] = [];
  for (const file of files) {
    outcomes.push(await themeArm(target).importFile(target.ownerId, file));
  }

  expect({ files: files.length, ok: outcomes.every((outcome) => outcome.ok), landed: (await ownedThemes(target)) - before }).toEqual({
    files: 1,
    ok: true,
    landed: THEME_COUNT,
  });
});
