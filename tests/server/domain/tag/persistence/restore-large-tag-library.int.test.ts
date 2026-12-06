// A tag library with more tags than one insert can bind restores whole into another library: every tag lands. The
// source library's tags are rows the product would take minutes to author through its doors, so they are written
// here; the library file is the product's own export of them.
// @subject packages/server/src/domain/tag/persistence/queries.ts

import type { PortableFile } from "@orb/contracts/portability";
import { tags } from "@orb/db";
import { chunkInsertRows } from "@orb/db/query";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { signedInBox } from "@orb/testkit/node/composed";
import { failOnExportNote } from "@orb/testkit/node/helpers";
import { eq } from "drizzle-orm";

// A tag row binds its 10 columns, so 3,300 tags in one insert bind 33,000 values, past SQLite's 32,766.
const TAG_COUNT = 3300;

function tagArm(root: ServerTestHarness): NonNullable<ReturnType<ServerTestHarness["app"]["portability"]["find"]>> {
  const descriptor = root.app.portability.find((entity) => entity.kind === "tag");
  if (descriptor === undefined) {
    throw new Error("production composition has no tag portability descriptor");
  }
  return descriptor;
}

async function ownedTags(root: ServerTestHarness): Promise<number> {
  return (await root.db.select({ id: tags.id }).from(tags).where(eq(tags.ownerId, root.ownerId))).length;
}

test("a tag library past one insert's bound variables restores every tag", { tags: ["slow"] }, async () => {
  await using source = await signedInBox();
  const at = source.clock.now();
  const rows = Array.from({ length: TAG_COUNT }, (_, index) => ({
    id: source.idSource.typeId(ID_PREFIX.tag),
    ownerId: source.ownerId,
    name: `Shelf ${index}`,
    createdAt: at,
  }));
  for (const chunk of chunkInsertRows(tags, rows)) {
    await source.db.insert(tags).values(chunk);
  }
  const files: PortableFile[] = [];
  for await (const file of tagArm(source).exportAll(source.ownerId, failOnExportNote)) {
    files.push(file);
  }
  const [library, ...others] = files;
  if (library === undefined || others.length > 0) {
    throw new Error("the tag library exports as one file");
  }
  await using target = await signedInBox();
  const before = await ownedTags(target);

  const outcome = await tagArm(target).importFile(target.ownerId, library);

  expect({ ok: outcome.ok, landed: (await ownedTags(target)) - before }).toEqual({ ok: true, landed: TAG_COUNT });
});
