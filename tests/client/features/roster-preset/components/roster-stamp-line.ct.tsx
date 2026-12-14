// @subject packages/client/src/features/roster-preset/components/roster-collection-rows.tsx
// @subject packages/client/src/features/roster-preset/surfaces/roster-member-surface.tsx
// A saved roster says when it was last saved, and once the host has edited it, when it began too: on its row in the library and above the
// roster it opens. Production entry: the Rosters library and the roster editor over a corpus root, the roster edited through the production
// verb after the clock moved. Layer: Playwright CT. Red: a row or an editor that never says when the roster began, or one that says it for a roster
// nobody has edited.

import { createRosterPresetSchema } from "@orb/contracts/roster-preset";
import type { RosterPresetId } from "@orb/kit/ids";
import { createTimeLib, MS_PER_DAY, UTC_TIME_ZONE } from "@orb/kit/time";
import type { ShellAmbientStory } from "@orb/testkit/browser";
import { seedShellState } from "@orb/testkit/browser/spec";
import {
  createShellAmbientReads,
  routeOrbSocket,
  routeTrpc,
  SECTION_PROCEDURES,
  SHELL_MOUNT_PROCEDURES,
  serveCorpusProcedures,
  trpcError,
} from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { rulePresetKnobBagToInputs } from "#client/features/roster-preset/lib/presets.ts";
import { ROSTER_GROUP_LABEL } from "#client/features/roster-preset/lib/roster-names.ts";
import { CREATED_STAMP_LEAD, SAVED_STAMP_LEAD } from "#client/lib/stamp-copy.ts";
import type { RosterMemberSaveStory } from "../surfaces/_member-save-stories.tsx";

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Root["internalCallerFor"]>>;
const SHELL_STORY = "tests/support/browser/ct-shell-reads-stories/ShellAmbientStory";
const MEMBER_STORY = "tests/client/features/roster-preset/surfaces/_member-save-stories/RosterMemberSaveStory";
const LIST_PROCEDURES = [...SECTION_PROCEDURES, ...SHELL_MOUNT_PROCEDURES, "rosterPreset.list"] as const;
const MEMBER_PROCEDURES = [...SECTION_PROCEDURES, "rosterPreset.count", "rosterPreset.get", "automation.listRulePresets"] as const;
const EDITED_NAME = "Edited roster";

// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

/** A corpus roster, saved a second time three days later through the production verb. */
async function editedRoster(root: Root): Promise<{ readonly caller: Caller; readonly id: RosterPresetId }> {
  const caller = await root.internalCallerFor(root.ownerId);
  const [template] = await caller.rosterPreset.list();
  if (template === undefined) {
    throw new Error("The corpus must hold a saved roster");
  }
  const original = await caller.rosterPreset.get({ presetId: template.id });
  const input = createRosterPresetSchema.parse({
    name: EDITED_NAME,
    description: original.description,
    anchorPersonaId: original.anchorPersonaId,
    game: original.game ?? undefined,
    groupConfig: original.groupConfig ?? undefined,
    members: original.members.map((member) => ({
      kind: "character",
      characterId: member.characterId,
      position: member.position,
      disabled: member.disabled,
      ...(member.talkativeness === null ? {} : { talkativeness: member.talkativeness }),
    })),
    rules: original.rules.map((rule) => ({ rulePresetId: rule.rulePresetId, knobs: rulePresetKnobBagToInputs(rule.knobs) })),
  });
  root.clock.advance(MS_PER_DAY * 3);
  await caller.rosterPreset.update({ presetId: original.id, input });
  return { caller, id: original.id };
}

test("a roster the host edited says when it began and when it was last saved on its library row", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const { caller, id } = await editedRoster(root);
  const roster = (await caller.rosterPreset.list()).find((row) => row.id === id);
  if (roster === undefined) {
    throw new Error("The edited roster is listed");
  }
  expect(roster.updatedAt).toBeGreaterThan(roster.createdAt);
  await routeTrpc(page, { ...createShellAmbientReads(corpus, root.ownerId), ...serveCorpusProcedures(caller, LIST_PROCEDURES) });
  await seedShellState(page, { activeSection: "config" });
  await mount<typeof ShellAmbientStory>(SHELL_STORY, {});
  await page
    .getByRole("button", { name: new RegExp(`^${RegExp.escape(ROSTER_GROUP_LABEL)}`, "u") })
    .first()
    .click();
  const rows = page.locator('[data-slot="list-row-root"]');
  await expect(rows.filter({ hasText: EDITED_NAME }).first()).toContainText(
    `${CREATED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(roster.createdAt)} · ${SAVED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(roster.updatedAt)}`,
  );
  // The positive control: a roster nobody edited is listed beside it and says only when it was saved.
  const untouched = (await caller.rosterPreset.list()).find((row) => row.id !== id);
  if (untouched === undefined) {
    throw new Error("The corpus holds a second roster");
  }
  await expect(rows.filter({ hasText: untouched.name }).first()).toContainText(`${SAVED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(untouched.updatedAt)}`);
  await expect(rows.filter({ hasText: untouched.name }).first()).not.toContainText(CREATED_STAMP_LEAD);
});

test("a roster the host edited says when it began and when it was last saved above its editor", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const { caller, id } = await editedRoster(root);
  const roster = await caller.rosterPreset.get({ presetId: id });
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, MEMBER_PROCEDURES),
    "stream.attach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
    "stream.detach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
  });
  await routeOrbSocket(page, { awaitRooms: [], frames: [] });
  await mount<typeof RosterMemberSaveStory>(MEMBER_STORY, { presetId: id });
  await expect(page.locator('[data-slot="roster-stamp"]')).toHaveText(
    `${CREATED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(roster.createdAt)} · ${SAVED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(roster.updatedAt)}`,
  );
});
