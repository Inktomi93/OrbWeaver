// @subject packages/contracts/src/preset/index.ts
// @subject packages/server/src/domain/preset/verbs/import-file.ts
// @subject packages/server/src/domain/preset/verbs/import.ts
// A preset file is foreign input, and the save door bounds each server-parameter text value and key, so the import meets
// the same bounds without refusing the file: it keeps the rest of the preset, drops each value past a bound, and names
// what it dropped in the import report. The stored preset is the observable. A backup restore lands its preset files
// through the same batch write and names each dropped value in the restore's notes.
import { MAX_PARAM_KEY_LENGTH, MAX_PARAM_TEXT_LENGTH } from "@orb/contracts/inference";
import { PORTABLE_DIRECTORIES } from "@orb/contracts/portability";
import { buildPresetFile, DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import { restoreBundleRun, signedInBox } from "@orb/testkit/node/composed";
import { strToU8, zipSync } from "fflate";

const TEMPERATURE = 0.7;
const AT_BOUND = "x".repeat(MAX_PARAM_TEXT_LENGTH);
const PAST_TEXT = "y".repeat(MAX_PARAM_TEXT_LENGTH + 1);
const PAST_KEY = "k".repeat(MAX_PARAM_KEY_LENGTH + 1);

function fileWith(serverParams: Readonly<Record<string, string | number>>): string {
  return JSON.stringify(buildPresetFile("Bounded", { ...DEFAULT_PROMPT_CONFIG, params: { temperature: TEMPERATURE, serverParams } }));
}

test("an import keeps the preset and drops each server-parameter value or key past its bound, naming each in the report", async ({ harness }) => {
  const caller = await harness.internalCallerFor(harness.ownerId);
  const fileText = fileWith({ grammar: PAST_TEXT, [PAST_KEY]: 1, ["tail_free"]: 0.5, ["stop_note"]: AT_BOUND });

  const preview = await caller.preset.previewFile({ fileText, fileName: "Bounded.json" });
  expect(preview.ok).toBe(true);
  expect(preview.ok ? preview.leftOut.map(({ field }) => field) : []).toEqual(["params.serverParams.grammar", `params.serverParams.${PAST_KEY}`]);
  // A note names the field and the bound, never the value it dropped.
  expect(JSON.stringify(preview)).not.toContain(PAST_TEXT);

  const landed = await caller.preset.importFile({ fileText, fileName: "Bounded.json" });
  if (!landed.ok || landed.presetId === undefined) {
    throw new Error("the import refused the file");
  }
  // The rest of the preset lands: the temperature, the value in bounds, and the one exactly at the bound.
  expect((await caller.preset.get({ id: landed.presetId })).config.params).toEqual({
    temperature: TEMPERATURE,
    serverParams: { ["tail_free"]: 0.5, ["stop_note"]: AT_BOUND },
  });
});

test("an import with every server-parameter value in bounds reports nothing left out and lands them all", async ({ harness }) => {
  const caller = await harness.internalCallerFor(harness.ownerId);
  const fileText = fileWith({ ["tail_free"]: 0.5, ["stop_note"]: AT_BOUND });

  const preview = await caller.preset.previewFile({ fileText, fileName: "Bounded.json" });
  expect(preview.ok ? preview.leftOut : null).toEqual([]);
  const landed = await caller.preset.importFile({ fileText, fileName: "Bounded.json" });
  if (!landed.ok || landed.presetId === undefined) {
    throw new Error("the import refused the file");
  }
  expect((await caller.preset.get({ id: landed.presetId })).config.params.serverParams).toEqual({ ["tail_free"]: 0.5, ["stop_note"]: AT_BOUND });
});

// fflate's DOS date reads local time and throws near the epoch, so a mid-year stamp stays valid in every zone.
const ZIP_MTIME = new Date("2025-07-01T12:00:00Z");
const backupOf = (files: Readonly<Record<string, string>>): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [`${PORTABLE_DIRECTORIES.preset}${name}`, strToU8(text)])), { mtime: ZIP_MTIME });

test("a backup restore lands each preset file and names, for the one holding a value past its bound, the value it dropped", async () => {
  await using box = await signedInBox();
  const run = await restoreBundleRun(
    box,
    backupOf({ ["bounded.json"]: fileWith({ grammar: PAST_TEXT, ["tail_free"]: 0.5 }), ["clean.json"]: fileWith({ ["stop_note"]: AT_BOUND }) }),
  );
  expect({ status: run.status, imported: run.result?.imported, failed: run.result?.failed }).toEqual({ status: "succeeded", imported: 2, failed: 0 });
  // One note, for the one value dropped, naming its field and never the value.
  expect(run.result?.notes).toEqual([expect.stringContaining("params.serverParams.grammar")]);
  expect(JSON.stringify(run.result)).not.toContain(PAST_TEXT);
});

test("a backup restore of a preset with every server-parameter value in bounds names nothing", async () => {
  await using box = await signedInBox();
  const run = await restoreBundleRun(box, backupOf({ ["clean.json"]: fileWith({ ["tail_free"]: 0.5, ["stop_note"]: AT_BOUND }) }));
  expect({ status: run.status, imported: run.result?.imported, notes: run.result?.notes }).toEqual({ status: "succeeded", imported: 1, notes: [] });
});
