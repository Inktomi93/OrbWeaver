// A book import into a library holding more books than one statement can bind still reads every owned book as a dedup
// candidate: the import of a book the library already holds reuses it. The many held books are rows the product would
// take hours to author through its doors, so they are written here, beside the owner's own starter books.
// @subject packages/server/src/domain/world-info/persistence/import-write.ts

import type { PortableFile } from "@orb/contracts/portability";
import { worldBooks } from "@orb/db";
import { chunkInsertRows } from "@orb/db/query";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { signedInBox } from "@orb/testkit/node/composed";
import { failOnExportNote } from "@orb/testkit/node/helpers";

// One more book than SQLite binds in one statement (32,766), so a read listing every owned book id cannot run.
const HELD_BOOKS = 32_767;

test("a book import into a library past one statement's bound variables reuses the book it already holds", { tags: ["slow"] }, async () => {
  await using box = await signedInBox();
  const descriptor = box.app.portability.find((entity) => entity.kind === "world-info");
  if (descriptor === undefined) {
    throw new Error("production composition has no world-info portability descriptor");
  }
  const files: PortableFile[] = [];
  for await (const file of descriptor.exportAll(box.ownerId, failOnExportNote)) {
    files.push(file);
  }
  const [held] = files;
  if (held === undefined) {
    throw new Error("the owner's first-login seed exported no book");
  }
  const at = box.clock.now();
  const rows = Array.from({ length: HELD_BOOKS }, (_, index) => ({
    id: box.idSource.typeId(ID_PREFIX.worldBook),
    ownerId: box.ownerId,
    name: `Shelf ${index}`,
    createdAt: at,
    updatedAt: at,
  }));
  for (const chunk of chunkInsertRows(worldBooks, rows)) {
    await box.db.insert(worldBooks).values(chunk);
  }

  const outcome = await descriptor.importFile(box.ownerId, held);

  expect(outcome).toMatchObject({ ok: true, created: false });
});
