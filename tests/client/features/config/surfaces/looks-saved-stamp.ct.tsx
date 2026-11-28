// Each theme the owner made in Looks says when it was last saved; a shipped theme's card carries no stamp, since its row is rewritten
// at every boot and the time would say nothing about the palette. The section is the production Looks body over a corpus root, and the
// theme is made and edited through the production verbs.
// @subject packages/client/src/features/config/components/appearance-looks-section.tsx
import { createThemeInputSchema } from "@orb/contracts/theme";
import { createTimeLib, MS_PER_DAY, UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { SAVED_STAMP_LEAD } from "#client/lib/stamp-copy.ts";
import type { LooksImportStory } from "./_looks-import-stories.tsx";

const STORY = "tests/client/features/config/surfaces/_looks-import-stories/LooksImportStory";
const PROCEDURES = ["settings.getUserSettings", "settings.listThemes"] as const;
const OWN_THEME = "Dusk one";

// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

test("a theme the owner made says when it was last saved, and a shipped theme's card says nothing", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const made = await caller.settings.createTheme(createThemeInputSchema.parse({ name: OWN_THEME, override: {} }));
  root.clock.advance(MS_PER_DAY * 3);
  const saved = await caller.settings.updateTheme({ id: made.id, input: { name: OWN_THEME, override: { background: "oklch(0.2 0.04 260)" } } });
  expect(saved.updatedAt).toBeGreaterThan(made.updatedAt);
  const shipped = (await caller.settings.listThemes()).find((theme) => theme.isSeed);
  if (shipped === undefined) {
    throw new Error("The corpus has no shipped theme");
  }
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof LooksImportStory>(STORY, {});

  await expect(page.getByRole("radio", { name: OWN_THEME, exact: true })).toHaveAccessibleDescription(
    `${SAVED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(saved.updatedAt)}`,
  );
  // The positive control above proves the section rendered with stamps on; the shipped card is then absent by decision, not by an empty list.
  await expect(page.getByRole("radio", { name: shipped.name, exact: true })).toHaveAccessibleDescription("");
});
