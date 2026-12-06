// A settings backup with a leaf the schema rejects imports every other leaf as the file carries it; only the rejected
// leaf falls back to its default, and the import names it.
// @subject packages/server/src/primitives/serde/user-settings/index.ts
// @subject packages/contracts/src/versioned-config/index.ts
// @subject packages/server/src/domain/settings/verbs/import-user-settings.ts
import { DEFAULT_USER_SETTINGS } from "@orb/contracts/settings";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { failOnExportNote } from "@orb/testkit/node/helpers";
import { z } from "zod";

type Principal = Awaited<ReturnType<ServerTestHarness["principalFor"]>>;

const FILENAME = "settings.json";
const namespaceSchema = z.record(z.string(), z.json());
const backupSchema = z.looseObject({ settings: z.record(z.string(), namespaceSchema) });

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
  { name: "one rejected leaf", rejected: { autoSwipe: null } },
  { name: "two rejected leaves", rejected: { autoSwipe: null, attachmentQuality: "sharp" } },
] as const)("a backup with $name imports every other leaf as the file carries it", async ({ rejected }) => {
  await using root = await createCorpusHarness(undefined, { startJobs: false });
  const owner = await root.principalFor(root.ownerId);
  await root.services.settings.updateUserSettingsSection({ principal: owner, input: { section: "chat", patch: { smoothStreamCps: 120 } } });
  await root.services.settings.updateUserSettingsSection({ principal: owner, input: { section: "appearance", patch: { elevation: "ramp" } } });
  const file = await exported(root, owner);
  const chat = file.settings["chat"] ?? {};
  // Positive control on the input: the owner's own values ride the file.
  expect({ cps: chat["smoothStreamCps"], elevation: file.settings["appearance"]?.["elevation"] }).toStrictEqual({ cps: 120, elevation: "ramp" });
  const broken = { ...file, settings: { ...file.settings, chat: { ...chat, ...rejected } } };
  // The stored values move away from the file's, so the import has to write them back.
  await root.services.settings.updateUserSettingsSection({ principal: owner, input: { section: "chat", patch: { smoothStreamCps: 80 } } });
  await root.services.settings.updateUserSettingsSection({ principal: owner, input: { section: "appearance", patch: { elevation: "flat" } } });

  const outcome = await settingsPort(root).importFile(owner.userId, { filename: FILENAME, bytes: new TextEncoder().encode(JSON.stringify(broken)) });

  expect(outcome).toMatchObject({ ok: true });
  const defaults: Record<string, unknown> = DEFAULT_USER_SETTINGS.chat;
  const healed = Object.fromEntries(Object.keys(rejected).map((leaf) => [leaf, defaults[leaf]]));
  expect((await exported(root, owner)).settings).toStrictEqual({ ...file.settings, chat: { ...chat, ...healed } });
  const droppedLeaves = Object.keys(rejected).map((leaf) => `chat.${leaf}`);
  const notes = outcome.ok ? (outcome.notes ?? []) : [];
  expect(droppedLeaves.map((leaf) => notes.some((note) => note.includes(leaf)))).toStrictEqual(droppedLeaves.map(() => true));
  expect(notes).toHaveLength(droppedLeaves.length);
});
