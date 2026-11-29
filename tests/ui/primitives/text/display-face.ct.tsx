// @subject packages/ui/src/primitives/text/text.tsx
// The display face sets a heading in the theme's display font role, which loads, while body text keeps the sans face;
// the heading stays a real heading of its level.

import { expect, test } from "@orb/testkit/ct-corpus";
import { TOKENS } from "@orb/ui/tokens";
import type { PixelSceneStory } from "../pixel-scene/_pixel-scene-stories.tsx";

const STORY = "tests/ui/primitives/pixel-scene/_pixel-scene-stories/PixelSceneStory";
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "reduce" } as const;

test.use({ viewport: { width: 480, height: 1100 } });

test("a display-face heading takes the display font role, and body text does not", async ({ mount, page }) => {
  await page.emulateMedia(MEDIA);
  const story = await mount<typeof PixelSceneStory>(STORY, {});
  const heading = story.getByRole("heading", { level: 2, name: "Name plate", exact: true });
  const display = await page.evaluate((cssVar) => getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim(), TOKENS["font.display"].cssVar);
  await expect(heading).toHaveCSS("font-family", display);
  await expect(story.getByText("A line said in the dialogue box.", { exact: true })).not.toHaveCSS("font-family", display);
  const [face] = display.split(",");
  expect(await page.evaluate(async (family) => (await document.fonts.load(`16px ${family ?? ""}`)).length, face)).toBeGreaterThan(0);
});
