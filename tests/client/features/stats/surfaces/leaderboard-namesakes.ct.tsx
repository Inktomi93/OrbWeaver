// The Insights leaderboard tells two played characters that share a name apart the way the library does: the one whose handle
// is its name's own slug shows the name alone, and its namesake shows its handle after the name, in the name's face. The shell,
// its Insights reads and the leaderboard are the production ones over a first-boot root.
// @subject packages/client/src/features/stats/surfaces/analytics-list-surface.tsx
import { CORPUS_MODE_LABELS } from "@orb/client/lib";
import { createCharacterSchema } from "@orb/contracts/character";
import { slugifyHandle } from "@orb/kit/slug";
import type { ShellAmbientStory } from "@orb/testkit/browser";
import { seedShellState } from "@orb/testkit/browser/spec";
import { routeAuthConfig, routeTrpc, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createFirstBootHarness } from "@orb/testkit/node/composed";
import { CORPUS_MODE_NAME } from "#client/features/discovery/lib/corpus-control-names.ts";
import { LEADERBOARD_ROW_ATTR } from "#client/features/stats/lib/leaderboard-row-attr.ts";

const STORY = "tests/support/browser/ct-shell-reads-stories/ShellAmbientStory";
const NAME = "Tamsin Reed";
const OTHER_HANDLE = "tamsin-of-the-moor";

test.use({ viewport: { width: 1280, height: 900 } });

test("two ranked characters that share a name read apart by the handle that differs, in the name's face", async ({ corpus, mount, page }) => {
  await using root = await createFirstBootHarness();
  const owner = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  const derived = slugifyHandle(NAME);
  for (const handle of [derived, OTHER_HANDLE]) {
    const character = await caller.character.create({
      input: createCharacterSchema.parse({ handle, name: NAME, description: "A drover.", greetings: [{ text: "Tamsin looks up." }] }),
    });
    const room = await root.services.chat.startChat({ principal: owner, characterIds: [character.id] });
    await root.app.chatRpgOps.postNarratorMessage(room.chat.id, "The room opens.");
  }
  await routeAuthConfig(page, corpus.auth.signedInConfig);
  await routeTrpc(page, serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...SHELL_MOUNT_PROCEDURES, "stats.leaderboard"]));
  await seedShellState(page, { activeSection: "corpus" });
  await mount<typeof ShellAmbientStory>(STORY, {});
  await page.getByRole("radiogroup", { name: CORPUS_MODE_NAME, exact: true }).getByRole("radio", { name: CORPUS_MODE_LABELS.insights, exact: true }).click();

  const rows = page.locator(`[${LEADERBOARD_ROW_ATTR}]`);
  const plain = rows.getByRole("button", { name: NAME, exact: true });
  const namesake = rows.getByRole("button", { name: `${NAME} · ${OTHER_HANDLE}`, exact: true });
  await expect(plain).toHaveCount(1);
  await expect(namesake).toHaveCount(1);
  await expect(plain.locator('[data-slot="list-row-title-qualifier"]')).toHaveCount(0);
  const qualifier = namesake.locator('[data-slot="list-row-title-qualifier"]');
  await expect(qualifier).toHaveText(OTHER_HANDLE);
  const faces = await namesake.evaluate((row) => {
    const face = (slot: string): string | null => {
      const node = row.querySelector(`[data-slot="${slot}"]`);
      return node === null ? null : getComputedStyle(node).fontFamily;
    };
    return { title: face("list-row-title"), qualifier: face("list-row-title-qualifier") };
  });
  expect(faces.qualifier).not.toBeNull();
  expect(faces.qualifier).toBe(faces.title);
});
