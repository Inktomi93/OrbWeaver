// @subject packages/client/src/features/preset/components/readout/readout-parts.tsx
// The Presets readout says what the preset's turn on the readout connection would warn about, such as an effort whose
// thinking can fill the reply cap, and says nothing where the turn warns of nothing.

import { CUSTOM_OPENAI_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { routeAuthConfig, routeTrpc, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makePromptConfig } from "@orb/testkit/iso";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page, PlaywrightTestArgs } from "@playwright/test";
import { PRESET_READOUT_OUTPUT_CAP_LABEL } from "#client/features/preset/lib/preset-names.ts";
import type { PresetReadoutStory } from "./_preset-readout-stories.tsx";

const STORY = "tests/client/features/preset/components/_preset-readout-stories/PresetReadoutStory";
const READOUT_READS = [
  ...SECTION_PROCEDURES,
  ...SHELL_MOUNT_PROCEDURES,
  "preset.listUsage",
  "preset.resolveEffective",
  "connection.resolveChatCapability",
  "connection.providersAvailable",
  "connection.list",
] as const;
const TURN_WARNING = '[data-slot="capability-turn-warning"]';

test.use({ viewport: { width: 1280, height: 900 } });

/** Mount the readout of a preset stating `params` against a chat connection whose model thinks at up to `max` effort, and
 *  return the warnings the server previews for it. */
async function openReadout(
  page: Page,
  mount: PlaywrightTestArgs["mount"],
  root: ServerTestHarness,
  params: UserIntent,
): Promise<readonly { readonly code: string; readonly message: string }[]> {
  const caller = await root.internalCallerFor(root.ownerId);
  const connection = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "deep-thinker",
    label: "Deep thinker",
    declared: {
      kind: "generation",
      server: { detectServer: false },
      generation: { reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "high", "max"] } },
    },
  });
  await caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const preset = await caller.preset.create({
    name: "Turn warnings",
    kind: "generation",
    config: makePromptConfig({ params: { ...DEFAULT_PROMPT_CONFIG.params, ...params } }),
  });
  const previewed = await caller.preset.resolveEffective({ id: preset.id });
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  await routeTrpc(page, serveCorpusProcedures(caller, READOUT_READS));
  await mount<typeof PresetReadoutStory>(STORY, { presetId: preset.id, view: "params", chatId: null });
  return previewed.carriage.warnings;
}

test("an effort that can think past the reply cap is named on the readout", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const warnings = await openReadout(page, mount, root, { effort: "max", maxOutputTokens: 256 });
  // The plain OpenAI-compatible row spells no effort field either, so the turn names that drop beside the cap note.
  expect(warnings.map((warning) => warning.code)).toEqual([WARNING_CODE.effortMayFillOutputCap, WARNING_CODE.effortDropped]);
  await expect(page.locator(TURN_WARNING)).toHaveText(warnings.map((warning) => warning.message));
});

test("a turn that warns of nothing shows no warning line beside its capability", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const warnings = await openReadout(page, mount, root, {});
  expect(warnings).toEqual([]);
  // The capability card is drawn, so the missing warning line is the turn's own.
  await expect(page.getByText(PRESET_READOUT_OUTPUT_CAP_LABEL, { exact: true })).toBeVisible();
  await expect(page.locator(TURN_WARNING)).toHaveCount(0);
});
