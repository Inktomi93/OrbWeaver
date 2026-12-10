// @subject packages/client/src/features/preset/components/readout/readout-parts.tsx
// The Presets readout says what the preset's turn on the readout connection would warn about, such as an effort whose
// thinking can fill the reply cap, and says nothing where the turn warns of nothing.

import { AXIS_TRAIT_WORDS, CANDIDATE_TAG_WORDS, COMPOSE_AXIS_LABELS, resolvedWarningText, unsentSamplersLine } from "@orb/client/lib";
import { COMPOSE_AXES, CUSTOM_OPENAI_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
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
type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
const TURN_WARNING = '[data-slot="capability-turn-warning"]';

test.use({ viewport: { width: 1280, height: 900 } });

/** Mount the readout of a preset stating `params` against a chat connection whose model thinks at up to `max` effort, and
 *  return the warnings the server previews for it. */
async function openReadout(
  { page, mount }: Pick<PlaywrightTestArgs, "mount"> & { readonly page: Page },
  root: ServerTestHarness,
  params: UserIntent,
  generation: Readonly<Record<string, unknown>> = {},
): Promise<Awaited<ReturnType<Caller["preset"]["resolveEffective"]>>["carriage"]> {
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
      generation: { reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "high", "max"] }, ...generation },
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
  return previewed.carriage;
}

test("an effort that can think past the reply cap is named on the readout", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { warnings } = await openReadout({ page, mount }, root, { effort: "max", maxOutputTokens: 256 });
  // The plain OpenAI-compatible row spells no effort field either, so the turn names that drop beside the cap note.
  expect(warnings.map((warning) => warning.code)).toEqual([WARNING_CODE.effortMayFillOutputCap, WARNING_CODE.effortDropped]);
  await expect(page.locator(TURN_WARNING)).toHaveText(warnings.map(resolvedWarningText));
});

test("a turn that warns of nothing shows no warning line beside its capability", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { warnings } = await openReadout({ page, mount }, root, {});
  expect(warnings).toEqual([]);
  // The capability card is drawn, so the missing warning line is the turn's own.
  await expect(page.getByText(PRESET_READOUT_OUTPUT_CAP_LABEL, { exact: true })).toBeVisible();
  await expect(page.locator(TURN_WARNING)).toHaveCount(0);
});

test("the readout names each carried axis's trait and a fallback's cause, and a quiet axis has no line", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const { axes } = await openReadout({ page, mount }, root, { effort: "high", temperature: 0.7 });
  const lines = page.locator('[data-slot="capability-axis-carried"]');
  const expected = COMPOSE_AXES.flatMap((axis) => {
    const carriage = axes[axis];
    if (carriage.status !== "carried") {
      return [];
    }
    const trait: Readonly<Record<string, string | null>> = AXIS_TRAIT_WORDS[axis];
    const words = [trait[carriage.trait], CANDIDATE_TAG_WORDS[carriage.tag]].filter((word) => word !== null && word !== undefined);
    return words.length === 0 ? [] : [`${COMPOSE_AXIS_LABELS[axis]}: ${words.join("; ")}`];
  });
  // Positive control: this turn carries something worth saying, so the check compares real lines.
  expect(expected.length).toBeGreaterThan(0);
  await expect(lines).toHaveText(expected);
});

const UNSENT_LINE = '[data-slot="capability-unsent-samplers"]';
const DROPS_PENALTIES = { unsentSamplers: ["frequencyPenalty", "presencePenalty"] };

test("a route that drops two samplers names only the one the preset sets", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  await openReadout({ page, mount }, root, { frequencyPenalty: 0.5 }, DROPS_PENALTIES);
  await expect(page.locator(UNSENT_LINE)).toHaveText(unsentSamplersLine(["frequency penalty"]));
});

test("a route that drops samplers the preset does not set shows no unsent line", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  await openReadout({ page, mount }, root, {}, DROPS_PENALTIES);
  // Positive control: the capability card is drawn, so the missing line is the unsent one's own.
  await expect(page.getByText(PRESET_READOUT_OUTPUT_CAP_LABEL, { exact: true })).toBeVisible();
  await expect(page.locator(UNSENT_LINE)).toHaveCount(0);
});
