// @subject packages/client/src/features/stats/surfaces/analytics-list-surface.tsx
// The Insights leaderboard loads past its first page: a ranking larger than one page states how far the walk has got of the whole
// ranking, scrolling to the tail pulls the next page by cursor, and the foot goes quiet once every ranked row is loaded.
import { ID_PREFIX } from "@orb/kit/ids";
import type { ShellAmbientStory } from "@orb/testkit/browser";
import { seedShellState } from "@orb/testkit/browser/spec";
import type { TrpcWireOutput } from "@orb/testkit/ct";
import { routeTrpc, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { present } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { leaderboardProgressText } from "#client/features/stats/lib/analytics-copy.ts";
import { ANALYTICS_LEADERBOARD_NAME } from "#client/features/stats/lib/analytics-names.ts";

const STORY = "tests/support/browser/ct-shell-reads-stories/ShellAmbientStory";
const SERVED = [...SECTION_PROCEDURES, ...SHELL_MOUNT_PROCEDURES].filter((path) => path !== "stats.leaderboard");
const RANKED = 70;
const PAGE_ROWS = 30;
const DEFAULT_PAGE_ROWS = 50;
// One scroll-and-look round of the tail wait: a page that has not landed by then is waited for by scrolling again.
const SCROLL_SETTLE_MS = 1000;

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

test("a ranking of seventy characters loads in pages, states the walk against the whole ranking, and goes quiet at the tail", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const template = present((await caller.stats.leaderboard({})).rows[0]);
  const population: TrpcWireOutput<"stats.leaderboard">["rows"] = Array.from({ length: RANKED }, (_unused, index) => ({
    ...template,
    characterId: root.idSource.typeId(ID_PREFIX.character),
    name: `Ranked ${String(index + 1)}`,
  }));
  const cursors: (number | undefined)[] = [];
  // The responder reads the request the way the verb does: the cursor skips what earlier pages returned.
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, SERVED),
    "stats.leaderboard": (input) => {
      cursors.push(input?.cursor);
      const from = input?.cursor ?? 0;
      return { total: RANKED, rows: population.slice(from, from + (input?.limit ?? DEFAULT_PAGE_ROWS)) };
    },
  });
  await seedShellState(page, { activeSection: "analytics" });
  await mount<typeof ShellAmbientStory>(STORY, {});

  const list = page.getByRole("list", { name: ANALYTICS_LEADERBOARD_NAME });
  await expect(list.getByRole("listitem").first()).toContainText("Ranked 1");
  await expect(page.getByText(leaderboardProgressText(PAGE_ROWS, RANKED), { exact: true })).toBeVisible();

  await list.evaluate((node) => node.scrollTo({ top: node.scrollHeight }));
  await expect(page.getByText(leaderboardProgressText(PAGE_ROWS * 2, RANKED), { exact: true })).toBeVisible();
  // The tail page grows the list after the scroll lands, so the scroll repeats until the last row is the ranking's last.
  await expect(async () => {
    await list.evaluate((node) => node.scrollTo({ top: node.scrollHeight }));
    await expect(list.getByRole("listitem").last()).toContainText(`Ranked ${String(RANKED)}`, { timeout: SCROLL_SETTLE_MS });
  }).toPass();
  await expect(page.getByText(/ranked characters loaded$/)).toHaveCount(0);
  expect(cursors.filter((cursor) => cursor !== undefined)).toEqual([0, PAGE_ROWS, PAGE_ROWS * 2]);
});
