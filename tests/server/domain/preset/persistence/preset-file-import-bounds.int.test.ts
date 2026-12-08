// @subject packages/contracts/src/preset/index.ts
// @subject packages/server/src/domain/preset/verbs/import-file.ts
// A preset file is foreign input, and the save door bounds each server-parameter text value and key, so the import meets
// the same bounds without refusing the file: it keeps the rest of the preset, drops each value past a bound, and names
// what it dropped in the import report. The stored preset is the observable.
import { MAX_PARAM_KEY_LENGTH, MAX_PARAM_TEXT_LENGTH } from "@orb/contracts/inference";
import { buildPresetFile, DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";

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
