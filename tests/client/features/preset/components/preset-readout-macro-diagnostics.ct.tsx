// @subject packages/client/src/features/preset/components/readout/actions-readout.tsx
// The Actions readout's Resolved section reads the same macro diagnostics as the template field beside it: a template with an
// unknown macro and an `{{expr}}` that does not parse is never told it "resolves", and each flagged entry names its macro and
// carries its severity word. A template with nothing to flag keeps its kind's sentence.

import { TEMPLATE_DEFS } from "@orb/contracts/preset";
import { isPresetProseSlotId, PROSE_SLOTS } from "@orb/contracts/prose";
import { routeAuthConfig, routeTrpc, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makePromptConfig } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { TEMPLATE_KIND_UNBOUND_GLOSS } from "#client/features/preset/lib/preset-names.ts";
import { MACRO_DIAGNOSTIC_SLOT, MACRO_SEVERITY_WORDS } from "#client/lib/macro-diagnostic-names.ts";
import type { PresetReadoutStory } from "./_preset-readout-stories.tsx";

const STORY = "tests/client/features/preset/components/_preset-readout-stories/PresetReadoutStory";
const READS = [
  ...SECTION_PROCEDURES,
  ...SHELL_MOUNT_PROCEDURES,
  "preset.listUsage",
  "regex.listForPreset",
  "chat.previewAssembly",
  "chat.previewActionTemplates",
] as const;
const UNKNOWN = "{{nosuchmacro}}";
const BAD_EXPR = "{{expr::1 +}}";

const proseDef = TEMPLATE_DEFS.find((def) => isPresetProseSlotId(def.id) && def.kind === "steer");
if (proseDef === undefined || !isPresetProseSlotId(proseDef.id)) {
  throw new Error("The template registry must hold a steer prose slot");
}
const SLOT = proseDef.id;

test("a prose template with an unknown macro and a broken expression is not told it resolves, and lists each flag with its severity", async ({
  mount,
  page,
}) => {
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const preset = await host.preset.create({
    name: "Readout witness",
    kind: "generation",
    config: makePromptConfig({ prose: { [SLOT]: { text: `Steer ${UNKNOWN} then ${BAD_EXPR}`, baseVersion: PROSE_SLOTS[SLOT].version } } }),
  });
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  await routeTrpc(page, serveCorpusProcedures(host, READS));
  await mount<typeof PresetReadoutStory>(STORY, { presetId: preset.id, view: "actions", chatId: null, templateId: SLOT });

  const entries = page.locator(`[data-slot="${MACRO_DIAGNOSTIC_SLOT}"]`);
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toContainText(UNKNOWN);
  await expect(entries.nth(0)).toContainText(MACRO_SEVERITY_WORDS.warning);
  await expect(entries.nth(1)).toContainText(MACRO_SEVERITY_WORDS.error);
  await expect(page.getByText(TEMPLATE_KIND_UNBOUND_GLOSS.steer, { exact: true })).toHaveCount(0);
});

test("a prose template with nothing to flag keeps its kind's sentence and lists nothing", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const preset = await host.preset.create({
    name: "Readout witness",
    kind: "generation",
    config: makePromptConfig({ prose: { [SLOT]: { text: "A steer with no macros.", baseVersion: PROSE_SLOTS[SLOT].version } } }),
  });
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  await routeTrpc(page, serveCorpusProcedures(host, READS));
  await mount<typeof PresetReadoutStory>(STORY, { presetId: preset.id, view: "actions", chatId: null, templateId: SLOT });

  await expect(page.getByText(TEMPLATE_KIND_UNBOUND_GLOSS.steer, { exact: true })).toBeVisible();
  await expect(page.locator(`[data-slot="${MACRO_DIAGNOSTIC_SLOT}"]`)).toHaveCount(0);
});
