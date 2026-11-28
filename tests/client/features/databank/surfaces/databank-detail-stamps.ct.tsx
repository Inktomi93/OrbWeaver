// A Databank document's detail says when it was added and last updated in the one stamp form every entity stamp shares: an instant under a
// minute old reads as the fresh word, where the absolute date it printed before reads as an old record. The shell, the list and the detail
// are the production ones over a corpus root, the document is made through the production create verb, and the browser clock is pinned just
// after it.
// @subject packages/client/src/features/databank/surfaces/databank-detail-surface.tsx
import { MS_PER_MINUTE } from "@orb/kit/time";
import type { ShellAmbientStory } from "@orb/testkit/browser";
import { seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { DATABANK_LIST_NAME } from "#client/features/databank/lib/databank-names.ts";
import { FRESH_STAMP_WORD } from "#client/lib/stamp-copy.ts";

const STORY = "tests/support/browser/ct-shell-reads-stories/ShellAmbientStory";
const READS = [...SECTION_PROCEDURES, "databank.bankHealth", "databank.listGlobal", "databank.listAttachments", "databank.get"] as const;
const DOCUMENT = "Lantern notes";
const FRESH_AGE_MS = MS_PER_MINUTE / 3;

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

test("a document made a moment ago reads as just now on both its Added and Updated rows", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness(undefined, { startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const made = await caller.databank.createFromText({ name: DOCUMENT, text: `${DOCUMENT} body.` });
  await page.clock.setFixedTime(made.document.createdAt + FRESH_AGE_MS);
  await routeTrpc(page, { ...createShellAmbientReads(corpus, root.ownerId), ...serveCorpusProcedures(caller, READS) });
  await seedShellState(page, { activeSection: "databank" });
  await mount<typeof ShellAmbientStory>(STORY, {});

  await page
    .getByRole("list", { name: DATABANK_LIST_NAME, exact: true })
    .getByRole("button", { name: new RegExp(`^${DOCUMENT}`, "u") })
    .click();
  await expect(page.locator('[data-slot="databank-content"]').getByText(FRESH_STAMP_WORD, { exact: true })).toHaveCount(2);
});
