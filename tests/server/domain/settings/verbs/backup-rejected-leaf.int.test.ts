// A settings backup with leaves the schema rejects imports every other leaf as the file carries it. A rejected leaf keeps
// the value the account already holds, a rejected list element is left out while the rest of the list lands, and the
// import names each one by its path and what took its place.
// @subject packages/server/src/primitives/serde/user-settings/index.ts
// @subject packages/contracts/src/versioned-config/index.ts
// @subject packages/server/src/domain/settings/verbs/import-user-settings.ts
import type { SettingNote } from "@orb/contracts/portability";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { failOnExportNote } from "@orb/testkit/node/helpers";
import { z } from "zod";

type Principal = Awaited<ReturnType<ServerTestHarness["principalFor"]>>;

const FILENAME = "settings.json";
const namespaceSchema = z.record(z.string(), z.json());
const backupSchema = z.looseObject({ settings: z.record(z.string(), namespaceSchema) });

// What the account holds when the file lands: every value differs from the file's.
const STORED_AUTO_SWIPE = { enabled: true, minLength: 5, blacklist: ["stored"] };
const STORED_ATTACHMENT_QUALITY = { imageDetail: "low", videoMaxResolution: "720" };

function settingsPort(root: ServerTestHarness): (typeof root.app.portability)[number] {
  const descriptor = root.app.portability.find((entity) => entity.kind === "user-settings");
  if (descriptor === undefined) {
    throw new Error("the production graph omitted the user-settings portability descriptor");
  }
  return descriptor;
}

async function exported(root: ServerTestHarness, principal: Principal): Promise<z.infer<typeof backupSchema>> {
  const texts: string[] = [];
  for await (const file of settingsPort(root).exportAll(principal.userId, failOnExportNote)) {
    texts.push(new TextDecoder().decode(file.bytes));
  }
  const [text] = texts;
  if (text === undefined) {
    throw new Error("the production export wrote no user-settings file");
  }
  return backupSchema.parse(JSON.parse(text));
}

test.for([
  {
    name: "one rejected leaf",
    file: { autoSwipe: null },
    lands: { autoSwipe: STORED_AUTO_SWIPE },
    noted: [{ path: "chat.autoSwipe", outcome: "kept" }],
  },
  {
    name: "two rejected leaves",
    file: { autoSwipe: null, attachmentQuality: "sharp" },
    lands: { autoSwipe: STORED_AUTO_SWIPE, attachmentQuality: STORED_ATTACHMENT_QUALITY },
    noted: [
      { path: "chat.autoSwipe", outcome: "kept" },
      { path: "chat.attachmentQuality", outcome: "kept" },
    ],
  },
  {
    name: "two rejected elements between kept ones",
    file: { autoSwipe: { enabled: false, minLength: 3, blacklist: ["a", 1, "b", 2, "c"] } },
    lands: { autoSwipe: { enabled: false, minLength: 3, blacklist: ["a", "b", "c"] } },
    noted: [
      { path: "chat.autoSwipe.blacklist.1", outcome: "left-out" },
      { path: "chat.autoSwipe.blacklist.3", outcome: "left-out" },
    ],
  },
  {
    // `customStoppingStrings` reads its list element by element and drops what fails, so the parse succeeds: only the file read can name the loss.
    name: "two rejected elements of a list that reads element by element",
    file: { customStoppingStrings: ["STOP", 1, "END", {}] },
    lands: { customStoppingStrings: ["STOP", "END"] },
    noted: [
      { path: "chat.customStoppingStrings.1", outcome: "left-out" },
      { path: "chat.customStoppingStrings.3", outcome: "left-out" },
    ],
  },
  {
    name: "a run of rejected elements and one at the end of the list",
    file: { autoSwipe: { enabled: false, minLength: 3, blacklist: ["keep1", 1, 2, "keep2", 3, "keep3", 4] } },
    lands: { autoSwipe: { enabled: false, minLength: 3, blacklist: ["keep1", "keep2", "keep3"] } },
    noted: [
      { path: "chat.autoSwipe.blacklist.1", outcome: "left-out" },
      { path: "chat.autoSwipe.blacklist.2", outcome: "left-out" },
      { path: "chat.autoSwipe.blacklist.4", outcome: "left-out" },
      { path: "chat.autoSwipe.blacklist.6", outcome: "left-out" },
    ],
  },
  {
    name: "a list whose every element is rejected, a nested list among them",
    file: { autoSwipe: { enabled: false, minLength: 3, blacklist: [1, ["nested"], {}] } },
    lands: { autoSwipe: { enabled: false, minLength: 3, blacklist: [] } },
    noted: [
      { path: "chat.autoSwipe.blacklist.0", outcome: "left-out" },
      { path: "chat.autoSwipe.blacklist.1", outcome: "left-out" },
      { path: "chat.autoSwipe.blacklist.2", outcome: "left-out" },
    ],
  },
  {
    name: "a rejected leaf beside a list with a rejected nested list",
    file: { autoSwipe: { enabled: "yes", minLength: 3, blacklist: ["a", ["nested"], "b"] } },
    lands: { autoSwipe: { enabled: STORED_AUTO_SWIPE.enabled, minLength: 3, blacklist: ["a", "b"] } },
    noted: [
      { path: "chat.autoSwipe.enabled", outcome: "kept" },
      { path: "chat.autoSwipe.blacklist.1", outcome: "left-out" },
    ],
  },
] as const)("a backup with $name imports every other leaf as the file carries it", async ({ file: rejected, lands, noted }) => {
  await using root = await createCorpusHarness(undefined, { startJobs: false });
  const owner = await root.principalFor(root.ownerId);
  const settings = root.services.settings;
  await settings.updateUserSettingsSection({ principal: owner, input: { section: "chat", patch: { smoothStreamCps: 120 } } });
  await settings.updateUserSettingsSection({ principal: owner, input: { section: "appearance", patch: { elevation: "ramp" } } });
  const file = await exported(root, owner);
  const chat = file.settings["chat"] ?? {};
  // Positive control on the input: the owner's own values ride the file.
  expect({ cps: chat["smoothStreamCps"], elevation: file.settings["appearance"]?.["elevation"] }).toStrictEqual({ cps: 120, elevation: "ramp" });
  const broken = { ...file, settings: { ...file.settings, chat: { ...chat, ...rejected } } };
  // The stored values move away from the file's, so the import has to write them back, or keep them where it skips.
  await settings.updateUserSettingsSection({
    principal: owner,
    input: { section: "chat", patch: { smoothStreamCps: 80, autoSwipe: STORED_AUTO_SWIPE, attachmentQuality: { imageDetail: "low" } } },
  });
  await settings.updateUserSettingsSection({ principal: owner, input: { section: "appearance", patch: { elevation: "flat" } } });

  const outcome = await settingsPort(root).importFile(owner.userId, { filename: FILENAME, bytes: new TextEncoder().encode(JSON.stringify(broken)) });

  expect(outcome).toMatchObject({ ok: true });
  expect((await exported(root, owner)).settings).toStrictEqual({ ...file.settings, chat: { ...chat, ...lands } });
  // Each rejected leaf rides the outcome as data: its path and what took its place, never as a line of text.
  const byPath = (notes: readonly SettingNote[]): SettingNote[] => notes.toSorted((left, right) => left.path.localeCompare(right.path));
  expect(outcome).toMatchObject({ ok: true, created: false });
  expect(outcome.ok ? { notes: outcome.notes, settingNotes: byPath("settingNotes" in outcome ? (outcome.settingNotes ?? []) : []) } : null).toStrictEqual({
    notes: undefined,
    settingNotes: byPath(noted),
  });
});

// A leaf whose schema carries its own default never fails the parse, so it is the leaf a file can overwrite without a word.
// Each kind keeps the value the account holds and is named.
test.for([
  { name: "an enum leaf", section: "appearance", key: "density", stored: "compact", file: "wild", noted: "appearance.density" },
  { name: "a number leaf outside its range", section: "appearance", key: "chatWidthPct", stored: 80, file: 5, noted: "appearance.chatWidthPct" },
  { name: "a number leaf that is no number", section: "worldInfo", key: "scanDepth", stored: 9, file: "deep", noted: "worldInfo.scanDepth" },
  {
    name: "an enum leaf inside an object",
    section: "chat",
    key: "attachmentQuality",
    stored: { imageDetail: "high", videoMaxResolution: "720" },
    file: { imageDetail: "sharp", videoMaxResolution: "720" },
    noted: "chat.attachmentQuality.imageDetail",
  },
  { name: "a list that is no list", section: "chat", key: "customStoppingStrings", stored: ["STOP"], file: "STOP", noted: "chat.customStoppingStrings" },
] as const)("a backup with $name the schema would heal keeps the account's value and names it", async ({ section, key, stored, file: rejected, noted }) => {
  await using root = await createCorpusHarness(undefined, { startJobs: false });
  const owner = await root.principalFor(root.ownerId);
  const defaults = await exported(root, owner);
  const namespace = defaults.settings[section] ?? {};
  const broken = { ...defaults, settings: { ...defaults.settings, [section]: { ...namespace, [key]: rejected } } };
  await root.services.settings.updateUserSettingsSection({ principal: owner, input: { section, patch: { [key]: stored } } });
  const before = (await exported(root, owner)).settings;
  // Positive control on the input: the account holds a value the file does not.
  expect(before[section]).not.toStrictEqual(namespace);

  const outcome = await settingsPort(root).importFile(owner.userId, { filename: FILENAME, bytes: new TextEncoder().encode(JSON.stringify(broken)) });

  expect((await exported(root, owner)).settings).toStrictEqual(before);
  expect(outcome.ok && "settingNotes" in outcome ? outcome.settingNotes : undefined).toStrictEqual([{ path: noted, outcome: "kept" }]);
});

test("a backup the schema accepts whole names nothing", async () => {
  await using root = await createCorpusHarness(undefined, { startJobs: false });
  const owner = await root.principalFor(root.ownerId);
  const file = await exported(root, owner);
  const bytesOf = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
  // Positive control: the same file with one leaf broken does name it, so the clean answer is the absence of a note and not a missing field.
  const broken = await settingsPort(root).importFile(owner.userId, {
    filename: FILENAME,
    bytes: bytesOf({ ...file, settings: { ...file.settings, chat: { ...file.settings["chat"], autoSwipe: null } } }),
  });
  expect(broken.ok && "settingNotes" in broken ? broken.settingNotes : undefined).toStrictEqual([{ path: "chat.autoSwipe", outcome: "kept" }]);

  const outcome = await settingsPort(root).importFile(owner.userId, { filename: FILENAME, bytes: bytesOf(file) });

  expect(outcome).toStrictEqual({ ok: true, created: false });
});
