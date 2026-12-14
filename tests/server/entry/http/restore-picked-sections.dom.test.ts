// A backup of any one section the export dialog offers restores through the upload path the Restore pane takes: the
// profile zip door answers that the zip is a backup, and the bundle door restores it. A backup made before backups
// carried a format file restores when its layout says so, and a characters-only one, whose layout a SillyTavern
// characters folder shares, is refused with its own reason instead of being guessed into either importer. A backup a
// newer build wrote is refused as newer at the zip door and the folder door alike, whatever keys its format file adds,
// and the bundle route, which skips both doors, refuses it before any file is written.
// @subject packages/server/src/entry/http/import-tree-zip.ts
// @subject packages/server/src/entry/http/import-tree.ts
// @subject packages/server/src/entry/http/export.ts
// @subject packages/server/src/domain/import/loader/import-bundle.ts

import { assetIdSchema } from "@orb/contracts/assets";
import { createCharacterSchema } from "@orb/contracts/character";
import { CSRF_HEADER, ownFunderOf } from "@orb/contracts/identity";
import type { ProfileZipRefusal } from "@orb/contracts/import";
import { IMPORT_BACKUP_NEWER, IMPORT_BACKUP_UNREADABLE, importStartedSchema, TREE_FILE_FIELD } from "@orb/contracts/import";
import { modelIdSchema } from "@orb/contracts/inference";
import { createPersonaSchema } from "@orb/contracts/persona";
import type { PortableKind } from "@orb/contracts/portability";
import { PORTABILITY_ROUTES, PORTABLE_BACKUP_FORMAT, PORTABLE_BACKUP_FORMAT_FILE, PORTABLE_BACKUP_FORMAT_VERSION } from "@orb/contracts/portability";
import { createRegexScriptSchema } from "@orb/contracts/regex";
import { createTagSchema } from "@orb/contracts/tag";
import { WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import { createBookSchema } from "@orb/contracts/world-info";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  exportLibrary,
  generateOwnerPicture,
  imageProvider,
  makeAssetBytes,
  restoreBundle,
  restoreBundleRun,
  seedAsset,
  seedCharacter,
  seedChat,
  seedCreatedTag,
  seedPersona,
  seedPreset,
  signedInBox,
} from "@orb/testkit/node/composed";
import { unzipSync, zipSync } from "fflate";
import { buildLibraryExportHref, EXPORTABLE_KINDS } from "#client/features/workloads/lib/portability-model.ts";
import { profileZipRefusalSchema } from "#contracts/import/profile-zip.ts";

// fflate's zipSync reads its DOS date from local time and refuses the epoch, so archives carry a mid-year UTC stamp.
const ZIP_MTIME = new Date("2025-07-01T12:00:00Z");
// The folder a picked backup sits in; the tree door strips it as the one wrapper.
const FOLDER = "backup";
// Asset ids restore verbatim, so the exporting library mints from its own band and never collides with the target's.
const SOURCE_ID_CURSOR = 2 ** 29;
const IMAGE_MODEL = modelIdSchema.parse("restored-section-image");
const PNG = "image/png";
// A format file as a later build might write it: a higher version, and a key this build has never seen.
const NEWER_FORMAT = new TextEncoder().encode(
  JSON.stringify({ ...PORTABLE_BACKUP_FORMAT, version: PORTABLE_BACKUP_FORMAT_VERSION + 1, kinds: ["regex", "theme"] }),
);

/** The download the export dialog starts for `kinds` ticked alone. */
async function dialogExport(root: ServerTestHarness, kinds: readonly PortableKind[]): Promise<Uint8Array> {
  const response = await root.http.request(buildLibraryExportHref(new Set(kinds)));
  expect(response.status).toBe(HTTP_STATUS.ok);
  return new Uint8Array(await response.arrayBuffer());
}

/** The zip door's answer to an upload, as the Restore pane sends it first: its status and any refusal reason. */
async function zipDoor(root: ServerTestHarness, zip: Uint8Array): Promise<{ readonly status: number; readonly reason: ProfileZipRefusal | null }> {
  const response = await root.http.request(PORTABILITY_ROUTES.importTreeZip, { method: "POST", headers: { [CSRF_HEADER]: "1" }, body: Uint8Array.from(zip) });
  if (response.status === HTTP_STATUS.noContent) {
    return { status: response.status, reason: null };
  }
  return { status: response.status, reason: profileZipRefusalSchema.safeParse(await response.json()).data?.reason ?? null };
}

/** The same archive as an older build wrote it: every entry but the format file. */
function withoutFormatFile(zip: Uint8Array): Uint8Array {
  const { [PORTABLE_BACKUP_FORMAT_FILE]: format, ...entries } = unzipSync(zip);
  expect(format, "the export wrote its format file").toBeDefined();
  return zipSync(entries, { mtime: ZIP_MTIME });
}

/** The same archive with its format file replaced by `format`. */
function withFormatFile(zip: Uint8Array, format: Uint8Array): Uint8Array {
  return zipSync({ ...unzipSync(zip), [PORTABLE_BACKUP_FORMAT_FILE]: format }, { mtime: ZIP_MTIME });
}

/** Post the archive's entries as a picked folder to the tree door, as the Restore pane sends an unzipped backup. */
async function folderDoor(root: ServerTestHarness, zip: Uint8Array): Promise<number> {
  const form = new FormData();
  for (const [path, bytes] of Object.entries(unzipSync(zip))) {
    const relPath = `${FOLDER}/${path}`;
    form.append(TREE_FILE_FIELD, new File([Uint8Array.from(bytes)], relPath), relPath);
  }
  const response = await root.http.request(PORTABILITY_ROUTES.importTree, { method: "POST", headers: { [CSRF_HEADER]: "1" }, body: form });
  if (response.status === HTTP_STATUS.accepted) {
    importStartedSchema.parse(await response.json());
  } else {
    await response.arrayBuffer();
  }
  return response.status;
}

/** One section's case: seed one item into the source library through its production verb, and read whether a library
 *  holds it, by the mark the seed returns. */
interface Section {
  readonly seed: (root: ServerTestHarness) => Promise<string>;
  readonly holds: (root: ServerTestHarness, mark: string) => Promise<boolean>;
}

type SectionKind = (typeof EXPORTABLE_KINDS)[number];

const MARK = "Ledger of the restored section";

async function callerOf(root: ServerTestHarness): Promise<Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>> {
  return await root.internalCallerFor(root.ownerId);
}

async function ownerOf(root: ServerTestHarness): Promise<Awaited<ReturnType<ServerTestHarness["requestPrincipalFor"]>>> {
  return await root.requestPrincipalFor(root.ownerId);
}

/** A gallery image the source owns, curated into its gallery; the mark is its content hash, which a restore keeps. */
async function seedGalleryImage(root: ServerTestHarness): Promise<string> {
  const principal = await ownerOf(root);
  const { stored } = await seedAsset(root, {
    automationDepth: 0,
    principal,
    kind: "gallery",
    mime: PNG,
    bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
  });
  await root.services.gallery.addToGallery({ principal, assetId: stored.assetId });
  return stored.hash;
}

// Every section the export dialog offers, each populated with one item a fresh library does not hold.
const SECTIONS: { readonly [K in SectionKind]: Section } = {
  character: {
    seed: async (root) => {
      await seedCharacter(root, {
        principal: await ownerOf(root),
        input: createCharacterSchema.parse({ handle: "restored-ledger", name: MARK, description: MARK }),
      });
      return MARK;
    },
    holds: async (root, mark) => (await (await callerOf(root)).character.list({})).items.some((row) => row.name === mark),
  },
  chat: {
    seed: async (root) => {
      const { view } = await seedChat(root, { principal: await ownerOf(root), characterIds: [], opening: "none" });
      return view.chat.id;
    },
    holds: async (root) => (await (await callerOf(root)).chat.listChats({ limit: 1 })).items.length > 0,
  },
  persona: {
    seed: async (root) => {
      await seedPersona(root, { principal: await ownerOf(root), input: createPersonaSchema.parse({ name: MARK, description: MARK }) });
      return MARK;
    },
    holds: async (root, mark) => (await (await callerOf(root)).persona.list()).some((row) => row.name === mark),
  },
  "world-info": {
    seed: async (root) => {
      await (await callerOf(root)).worldInfo.createBook({ input: createBookSchema.parse({ name: MARK }) });
      return MARK;
    },
    holds: async (root, mark) => (await (await callerOf(root)).worldInfo.listBooks()).some((row) => row.name === mark),
  },
  regex: {
    seed: async (root) => {
      await (await callerOf(root)).regex.createScript({
        input: createRegexScriptSchema.parse({ name: MARK, findRegex: "ledger", replaceString: "record", targets: [], passes: [] }),
      });
      return MARK;
    },
    holds: async (root, mark) => (await (await callerOf(root)).regex.listScripts()).some((row) => row.name === mark),
  },
  "word-lists": {
    seed: async (root) => {
      await (await callerOf(root)).wordLists.create({ name: MARK, effect: WORD_EFFECT_DEFAULT, entries: [MARK] });
      return MARK;
    },
    holds: async (root, mark) => (await (await callerOf(root)).wordLists.list()).some((row) => row.name === mark),
  },
  databank: {
    seed: async (root) => {
      await root.services.databank.createFromText({
        signal: new AbortController().signal,
        principal: await ownerOf(root),
        name: MARK,
        text: MARK,
        funder: ownFunderOf(await ownerOf(root)),
      });
      return MARK;
    },
    holds: async (root, mark) => (await (await callerOf(root)).databank.list({ limit: 10 })).items.some((row) => row.name === mark),
  },
  preset: {
    seed: async (root) => {
      await seedPreset(root, root.ownerId, { name: MARK, kind: "custom" });
      return MARK;
    },
    holds: async (root, mark) => (await (await callerOf(root)).preset.list()).some((row) => row.name === mark),
  },
  theme: {
    seed: async (root) => {
      await root.services.settings.createTheme({ principal: await ownerOf(root), input: { name: MARK, override: {}, css: null } });
      return MARK;
    },
    holds: async (root, mark) => (await root.services.settings.listThemes({ principal: await ownerOf(root) })).some((row) => row.name === mark),
  },
  "user-settings": {
    seed: async (root) => {
      await (await callerOf(root)).settings.updateUserSettingsSection({ section: "chat", patch: { autoContinueRounds: 3 } });
      return "3";
    },
    holds: async (root, mark) => String((await (await callerOf(root)).settings.getUserSettings()).config.chat.autoContinueRounds) === mark,
  },
  tag: {
    seed: async (root) => {
      await seedCreatedTag(root, { principal: await ownerOf(root), input: createTagSchema.parse({ name: MARK }) });
      return MARK;
    },
    holds: async (root, mark) => (await root.services.tag.listTagsWithUsage({ principal: await ownerOf(root) })).some((row) => row.name === mark),
  },
  gallery: {
    seed: seedGalleryImage,
    holds: async (root, mark) => (await root.services.gallery.listGallery({ principal: await ownerOf(root), limit: 100 })).some((row) => row.hash === mark),
  },
  imagery: {
    seed: async (root) => await generateOwnerPicture(root, IMAGE_MODEL),
    holds: async (root, mark) => (await (await callerOf(root)).imagery.readProvenance({ assetId: assetIdSchema.parse(mark) })) !== null,
  },
};

async function jobsOf(root: ServerTestHarness): Promise<number> {
  return (await root.services.workloads.list({ caller: await root.requestPrincipalFor(root.ownerId) })).length;
}

for (const kind of EXPORTABLE_KINDS) {
  test(`a backup of ${kind} alone, as the export dialog downloads it, is a backup to the zip door and restores what it holds`, async () => {
    const section = SECTIONS[kind];
    const pictures: Uint8Array[] = [];
    await using source = await signedInBox({ ids: createSeededIds(SOURCE_ID_CURSOR), providerFetch: imageProvider(IMAGE_MODEL, pictures) });
    pictures.push(makeAssetBytes(source.idSource.typeId(ID_PREFIX.asset)));
    const mark = await section.seed(source);
    const backup = await dialogExport(source, [kind]);
    await using target = await signedInBox();
    // The absence control: a fresh library lacks what the source seeded, so holding it after is the restore's doing.
    const before = await section.holds(target, mark);

    const door = await zipDoor(target, backup);
    const restored = await restoreBundle(target, backup);

    expect({ door, restored, held: { before, after: await section.holds(target, mark) } }).toEqual({
      door: { status: HTTP_STATUS.noContent, reason: null },
      restored: { status: "succeeded", skipped: 0, failed: 0 },
      held: { before: false, after: true },
    });
  });
}

test("a settings-only library export with no media directory is a backup to the zip door and restores", async () => {
  await using box = await signedInBox();
  const backup = await exportLibrary(box, ["user-settings"]);

  const door = await zipDoor(box, backup);
  const restored = await restoreBundle(box, backup);

  expect({ door, restored }).toEqual({ door: { status: HTTP_STATUS.noContent, reason: null }, restored: { status: "succeeded", skipped: 0, failed: 0 } });
});

test("a whole-library backup made before the format file is still a backup to the zip door", async () => {
  await using box = await signedInBox();
  const older = withoutFormatFile(await exportLibrary(box));

  expect(await zipDoor(box, older)).toEqual({ status: HTTP_STATUS.noContent, reason: null });
});

test("a characters-only backup made before the format file is refused as unmarked, and starts no import", async () => {
  await using box = await signedInBox();
  const older = withoutFormatFile(await dialogExport(box, ["character"]));
  const before = await jobsOf(box);

  const door = await zipDoor(box, older);

  expect({ door, started: (await jobsOf(box)) - before }).toEqual({
    door: { status: HTTP_STATUS.badRequest, reason: "unmarked-backup" satisfies ProfileZipRefusal },
    started: 0,
  });
});

test("a backup a newer build wrote, whose format file adds a key, is refused as newer at the zip door and starts no import", async () => {
  await using box = await signedInBox();
  const backup = await dialogExport(box, ["user-settings"]);
  const before = await jobsOf(box);

  const door = await zipDoor(box, withFormatFile(backup, NEWER_FORMAT));

  expect({ door, started: (await jobsOf(box)) - before }).toEqual({
    door: { status: HTTP_STATUS.badRequest, reason: "newer-backup" satisfies ProfileZipRefusal },
    started: 0,
  });
});

test("a backup folder a newer build wrote is refused at the folder door, where the same folder this build wrote is taken", async () => {
  await using box = await signedInBox();
  const backup = await dialogExport(box, ["user-settings"]);
  const before = await jobsOf(box);

  const newer = await folderDoor(box, withFormatFile(backup, NEWER_FORMAT));
  const refusedStarted = (await jobsOf(box)) - before;
  // The positive control: the folder this build wrote is admitted, so the refusal above is the format file's.
  const current = await folderDoor(box, backup);

  expect({ newer, refusedStarted, current }).toEqual({ newer: HTTP_STATUS.badRequest, refusedStarted: 0, current: HTTP_STATUS.accepted });
});

// A format file this build cannot restore, by the verdict the zip and folder doors give: a newer version, or bytes that
// are no format file at all.
const REFUSED_FORMATS = {
  newer: { format: NEWER_FORMAT, error: IMPORT_BACKUP_NEWER },
  unreadable: { format: new TextEncoder().encode("not a format file"), error: IMPORT_BACKUP_UNREADABLE },
} as const;

test.for(Object.entries(REFUSED_FORMATS))(
  "a backup whose format file is %s, posted straight to the bundle route, is refused before it imports anything",
  async ([, { format, error }]) => {
    await using box = await signedInBox();
    const section = SECTIONS["user-settings"];
    const mark = await section.seed(box);
    const backup = await dialogExport(box, ["user-settings"]);
    await using target = await signedInBox();

    const refused = await restoreBundleRun(target, withFormatFile(backup, format));
    const heldAfterRefusal = await section.holds(target, mark);
    // The positive control: the same backup as this build wrote it restores its setting through the same route.
    const current = await restoreBundle(target, backup);

    expect({ refused, heldAfterRefusal, current, heldAfterRestore: await section.holds(target, mark) }).toEqual({
      refused: { status: "failed", error, result: null },
      heldAfterRefusal: false,
      current: { status: "succeeded", skipped: 0, failed: 0 },
      heldAfterRestore: true,
    });
  },
);
