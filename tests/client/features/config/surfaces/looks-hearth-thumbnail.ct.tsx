// Hearth is the base palette and owns no [data-theme] block, so its Looks thumbnail names the base palette block itself:
// under a Light ambient page it still paints Hearth's own surface, never the page's.
import { routeTrpc } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusReadResponder } from "@orb/testkit/iso";
import { TOKENS } from "@orb/ui/tokens";
import type { LooksUnderLightStory } from "./_looks-under-light-stories.tsx";

test("the Hearth thumbnail paints the base surface on a Light page", async ({ corpus, corpusViewer, mount, page }) => {
  const listThemes = createCorpusReadResponder("settings.listThemes", corpusViewer.userId, corpus.reads["settings.listThemes"]);
  await routeTrpc(page, {
    "sessions.me": createCorpusReadResponder("sessions.me", corpusViewer.userId, corpus.reads["sessions.me"]),
    "settings.getUserSettings": createCorpusReadResponder("settings.getUserSettings", corpusViewer.userId, corpus.reads["settings.getUserSettings"]),
    "settings.listThemes": listThemes,
  });
  await mount<typeof LooksUnderLightStory>("tests/client/features/config/surfaces/_looks-under-light-stories/LooksUnderLightStory", {});
  // The corpus also holds a copy of the base palette, named after it, so the card is picked by the whole name the
  // server flags as the base palette's.
  const hearth = listThemes(undefined).find((theme) => theme.isDefault);
  expect(hearth, "the corpus holds a base palette").toBeDefined();
  const hearthRoom = page.getByRole("radio", { name: hearth?.name ?? "", exact: true }).locator('[data-slot="theme-mini-room"]');
  await expect(hearthRoom).toBeVisible();
  const painted = await hearthRoom.evaluate((element, base) => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = base;
    document.body.append(probe);
    const expected = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { expected, actual: getComputedStyle(element).backgroundColor };
  }, TOKENS["color.background"].value);
  expect(painted.actual).toBe(painted.expected);
});
