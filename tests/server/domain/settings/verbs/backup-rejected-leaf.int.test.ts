// A settings backup with leaves the schema rejects imports every other leaf as the file carries it. A rejected leaf keeps
// the value the account already holds, a rejected list element is left out while the rest of the list lands, and the
// import names each one.
// @subject packages/server/src/primitives/serde/user-settings/index.ts
// @subject packages/contracts/src/versioned-config/index.ts
// @subject packages/server/src/domain/settings/verbs/import-user-settings.ts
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
    noted: ["chat.autoSwipe"],
  },
  {
    name: "two rejected leaves",
    file: { autoSwipe: null, attachmentQuality: "sharp" },
    lands: { autoSwipe: STORED_AUTO_SWIPE, attachmentQuality: STORED_ATTACHMENT_QUALITY },
    noted: ["chat.autoSwipe", "chat.attachmentQuality"],
  },
  {
    name: "two rejected elements between kept ones",
    file: { autoSwipe: { enabled: false, minLength: 3, blacklist: ["a", 1, "b", 2, "c"] } },
    lands: { autoSwipe: { enabled: false, minLength: 3, blacklist: ["a", "b", "c"] } },
    noted: ["chat.autoSwipe.blacklist.1", "chat.autoSwipe.blacklist.3"],
  },
  {
    name: "a run of rejected elements and one at the end of the list",
    file: { autoSwipe: { enabled: false, minLength: 3, blacklist: ["keep1", 1, 2, "keep2", 3, "keep3", 4] } },
    lands: { autoSwipe: { enabled: false, minLength: 3, blacklist: ["keep1", "keep2", "keep3"] } },
    noted: ["chat.autoSwipe.blacklist.1", "chat.autoSwipe.blacklist.2", "chat.autoSwipe.blacklist.4", "chat.autoSwipe.blacklist.6"],
  },
  {
    name: "a list whose every element is rejected, a nested list among them",
    file: { autoSwipe: { enabled: false, minLength: 3, blacklist: [1, ["nested"], {}] } },
    lands: { autoSwipe: { enabled: false, minLength: 3, blacklist: [] } },
    noted: ["chat.autoSwipe.blacklist.0", "chat.autoSwipe.blacklist.1", "chat.autoSwipe.blacklist.2"],
  },
  {
    name: "a rejected leaf beside a list with a rejected nested list",
    file: { autoSwipe: { enabled: "yes", minLength: 3, blacklist: ["a", ["nested"], "b"] } },
    lands: { autoSwipe: { enabled: STORED_AUTO_SWIPE.enabled, minLength: 3, blacklist: ["a", "b"] } },
    noted: ["chat.autoSwipe.enabled", "chat.autoSwipe.blacklist.1"],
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
  const notes = outcome.ok ? (outcome.notes ?? []) : [];
  const named = noted.map((path) => notes.filter((note) => note.startsWith(`\`settings.${path}\``)).length);
  expect({ named, count: notes.length }).toStrictEqual({ named: noted.map(() => 1), count: noted.length });
});
