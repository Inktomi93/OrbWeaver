// A standalone SillyTavern world file whose entry spells a field wrong still imports, and the import names each field it
// left out the way a card import does: by its path in the file, through the Books door and in a profile folder's report.
// @subject packages/server/src/primitives/serde/world-info/index.ts
// @subject packages/server/src/domain/world-info/verbs/import.ts
// @subject packages/server/src/domain/import/loader/profile-directory.ts

import { readFile } from "node:fs/promises";
import { importNoteLine, ST_SETTINGS_FILE } from "@orb/contracts/import";
import { nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { admit, finishRun, harness, settings } from "./_st-tree-door.ts";

const BOOK = "Eldoria";
const BOOK_FILE = `${BOOK}.json`;
const MALFORMED_ENTRY = "3";
// A folder is a SillyTavern profile when it carries its settings file.
const PROFILE = { [ST_SETTINGS_FILE]: settings({}) };
// `comment` is a number, `order` is a word, and `key` is a string where SillyTavern writes a list.
const MALFORMED_FIELDS = [`entries.${MALFORMED_ENTRY}.comment`, `entries.${MALFORMED_ENTRY}.order`, `entries.${MALFORMED_ENTRY}.key`];

// SillyTavern wire text is snake_case by spec, so the world file is raw JSON.
function worldFile(malformed: boolean): string {
  return JSON.stringify({
    entries: {
      "0": { uid: 0, key: ["eldoria"], comment: "Eldoria", content: "A forest.", order: 100 },
      [MALFORMED_ENTRY]: malformed
        ? { uid: 3, key: "marsh", comment: 7, content: "A marsh.", order: "first" }
        : { uid: 3, key: ["marsh"], comment: "Marsh", content: "A marsh.", order: 90 },
    },
  });
}

/** Whether `lines` carry a note that leads with `field`, in the format the import writes every note in. */
function names(lines: readonly string[], field: string): boolean {
  return lines.some((line) => line.includes(importNoteLine({ field, reason: "" })));
}

test("a world file with malformed entry fields lands and names each field the import left out", async () => {
  await using root = await harness();
  const caller = await root.internalCallerFor(root.ownerId);

  const landed = await caller.worldInfo.importFile({ fileText: worldFile(true), filename: BOOK_FILE });

  const [book] = await caller.worldInfo.listBooks();
  const entries = await caller.worldInfo.listEntries({ bookId: present(book).id });
  expect({ created: landed.created, contents: entries.map(({ content }) => content).toSorted() }).toEqual({
    created: true,
    contents: ["A forest.", "A marsh."],
  });
  expect(nonEmpty(MALFORMED_FIELDS).filter((field) => !names(landed.notes, field))).toEqual([]);

  // The control: the same file well formed says nothing, so the names above are verdicts on the malformed fields.
  const clean = await caller.worldInfo.importFile({ fileText: worldFile(false), filename: "Clean.json" });
  expect(clean.notes).toEqual([]);
});

test("a profile folder's world file names each field the import left out in the report, and a well-formed one says nothing", async () => {
  await using root = await harness();

  const malformed = await finishRun(root, await admit(root, { ...PROFILE, [`worlds/${BOOK_FILE}`]: worldFile(true) }));
  const report = await readFile(present(malformed.reportPath), "utf8");
  expect(nonEmpty(MALFORMED_FIELDS).filter((field) => !names(report.split("\n"), field))).toEqual([]);

  const clean = await finishRun(root, await admit(root, { ...PROFILE, "worlds/Clean.json": worldFile(false) }));
  const cleanReport = await readFile(present(clean.reportPath), "utf8");
  expect(nonEmpty(MALFORMED_FIELDS).filter((field) => names(cleanReport.split("\n"), field))).toEqual([]);
});
