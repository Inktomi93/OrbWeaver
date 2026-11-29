// The Background section's fit and blur controls read their manifest dependencies against the viewer's own settings: with no
// background picked they stay on screen disabled and described, and with one picked they are live.
// @subject packages/client/src/features/app-shell/components/appearance-background-section.tsx

import type { AppearanceSettings } from "@orb/contracts/settings";
import { routeTrpc } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import { BACKGROUND_UNPICKED_REASON } from "#client/features/app-shell/lib/app-shell-names.ts";
import { BACKGROUND_BLUR_LABEL, BACKGROUND_FIT_LABEL } from "#client/features/app-shell/lib/appearance-background-labels.ts";
import type { BackgroundSectionStory } from "./_background-upload-stories.tsx";

const STORY = "tests/client/features/app-shell/components/_background-upload-stories/BackgroundSectionStory";

/** The corpus viewer's settings with `kind` as the picked background's kind. */
function settingsWithKind(
  corpus: CorpusPlayback,
  kind: AppearanceSettings["backgroundImageKind"],
): CorpusPlayback["reads"]["settings.getUserSettings"][number]["output"] {
  const [captured] = corpus.reads["settings.getUserSettings"];
  if (captured === undefined) {
    throw new Error("The corpus has no settings capture");
  }
  const settings = captured.output;
  return { ...settings, config: { ...settings.config, appearance: { ...settings.config.appearance, backgroundImageKind: kind } } };
}

test("with no background picked, fit and blur stay on screen disabled and say why", async ({ corpus, mount, page }) => {
  const settings = settingsWithKind(corpus, "none");
  await routeTrpc(page, { "settings.getUserSettings": () => settings });
  await mount<typeof BackgroundSectionStory>(STORY, {});

  const fit = page.getByRole("combobox", { name: BACKGROUND_FIT_LABEL, exact: true });
  const blur = page.getByRole("slider", { name: BACKGROUND_BLUR_LABEL, exact: true });
  await expect(fit).toBeDisabled();
  await expect(blur).toBeDisabled();
  await expect(fit).toHaveAccessibleDescription(BACKGROUND_UNPICKED_REASON);
  await expect(blur).toHaveAccessibleDescription(BACKGROUND_UNPICKED_REASON);
});

test("with a background picked in the viewer's settings, fit and blur are live", async ({ corpus, mount, page }) => {
  const settings = settingsWithKind(corpus, "asset");
  await routeTrpc(page, { "settings.getUserSettings": () => settings });
  await mount<typeof BackgroundSectionStory>(STORY, {});

  const fit = page.getByRole("combobox", { name: BACKGROUND_FIT_LABEL, exact: true });
  const blur = page.getByRole("slider", { name: BACKGROUND_BLUR_LABEL, exact: true });
  await expect(fit).toBeEnabled();
  await expect(blur).toBeEnabled();
  await expect(fit).not.toHaveAccessibleDescription(BACKGROUND_UNPICKED_REASON);
});
