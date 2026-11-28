// @subject packages/client/src/features/rpg/components/rpg-character-detail.tsx
// A character's takeover says when its sheet was last saved, taken from the sheet row the host's edit wrote; an actor with no sheet row
// reads the default sheet and shows no stamp.
import { createCharacterSchema } from "@orb/contracts/character";
import { createTimeLib, MS_PER_DAY, UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness, seedRpgGame } from "@orb/testkit/node/composed";
import { RPG_CHARACTER_BACK_NAME } from "#client/features/rpg/lib/rpg-names.ts";
import { SAVED_STAMP_LEAD } from "#client/lib/stamp-copy.ts";
import type { RpgContextTabStory } from "./_own-key-panels-stories.tsx";

const TAB_STORY = "tests/client/features/rpg/components/_own-key-panels-stories/RpgContextTabStory";
const CHARACTER_NAME = "Ledger warden";

// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });

test("a character's takeover says when its sheet was last saved, and an actor with no sheet row says nothing", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const principal = await root.principalFor(root.ownerId);
  const character = await caller.character.create({
    input: createCharacterSchema.parse({ handle: "ledger-warden", name: CHARACTER_NAME, description: "Keeps the ledger." }),
  });
  const chatId = (await caller.chat.startChat({ characterIds: [character.id], opening: "none" })).chat.id;
  await seedRpgGame(root, { principal, chatId, mode: "lite", ruleset: "d20" });
  const actorRef = { kind: "character", characterId: character.id } as const;
  await caller.rpg.patchSheet({ chatId, actorRef, patch: { className: "Warden" } });
  root.clock.advance(MS_PER_DAY * 3);
  await caller.rpg.patchSheet({ chatId, actorRef, patch: { level: 2 } });
  const tracker = await caller.rpg.getTrackerView({ chatId });
  const savedAt = tracker.actors.find((actor) => actor.name === CHARACTER_NAME)?.sheetSavedAt;
  if (savedAt === null || savedAt === undefined) {
    throw new Error("The patched character's actor view carries no sheet stamp");
  }
  // The stamp is the second save's instant, not the first's.
  expect(savedAt).toBe(root.clock.now());
  await routeTrpc(
    page,
    serveCorpusProcedures(caller, [
      "sessions.me",
      "settings.getUserSettings",
      "chat.getChat",
      "chat.listMessages",
      "rpg.getGame",
      "rpg.getTrackerView",
      "rpg.revealHidden",
    ]),
  );
  await mount<typeof RpgContextTabStory>(TAB_STORY, { chatId, tab: "rpg.status" });
  const list = page.locator('[data-slot="rpg-status-tab"]');
  const takeover = page.locator('[data-slot="rpg-character-detail"]');
  const cards = list.locator('[data-slot="rpg-status-card"]');

  await cards
    .filter({ hasText: CHARACTER_NAME })
    .getByRole("button", { name: /^Open /u })
    .click();
  await expect(takeover.locator('[data-slot="sheet-saved"]')).toHaveText(`${SAVED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(savedAt)}`);

  // The positive control above proves the line renders where a sheet row exists; the other actor has none.
  await takeover.getByRole("button", { name: RPG_CHARACTER_BACK_NAME, exact: true }).click();
  await cards
    .filter({ hasNotText: CHARACTER_NAME })
    .first()
    .getByRole("button", { name: /^Open /u })
    .click();
  await expect(takeover).toBeVisible();
  await expect(takeover.locator('[data-slot="sheet-saved"]')).toHaveCount(0);
});
