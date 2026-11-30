// A world-info book imported from the library's overflow menu names each entry field its file spelled wrong, in a notice
// that stays up beside the book; a file read whole raises none. The server is the real world-info verb on a corpus root,
// so the fields named are what production left out of the file.
// @subject packages/client/src/features/world-info/hooks/use-world-info-collection.ts
// @subject packages/client/src/lib/world-book-import-copy.ts

import { routeTrpc, serveCorpusProcedures, trpcHold } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusReadResponder } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import type { WorldInfoLandingStory } from "./_book-import-stories.tsx";

const STORY = "tests/client/features/world-info/surfaces/_book-import-stories/WorldInfoLandingStory";
const READS = ["worldInfo.countBooks", "worldInfo.listBooksWithUsage", "worldInfo.importFile"] as const;
const TOAST = '[data-slot="toast-root"]';
// `comment` is a number and `order` is a word, where SillyTavern writes a string and a number.
const FIRST_FIELD = "entries.3.comment";
const MALFORMED_FIELDS = [FIRST_FIELD, "entries.3.order"];

// SillyTavern wire text is snake_case by spec, so the world file is raw JSON.
function worldFile(malformed: boolean): string {
  return JSON.stringify({
    entries: {
      "0": { uid: 0, key: ["eldoria"], comment: "Eldoria", content: "A forest.", order: 100 },
      "3": malformed
        ? { uid: 3, key: ["marsh"], comment: 7, content: "A marsh.", order: "first" }
        : { uid: 3, key: ["marsh"], comment: "Marsh", content: "A marsh.", order: 90 },
    },
  });
}

async function importBook(page: Page, name: string, text: string): Promise<void> {
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(text) });
}

test.use({ viewport: { width: 1280, height: 800 } });

test("a book whose file spelled entry fields wrong names each one in a notice that stays up, and a clean file raises none", async ({
  corpus,
  corpusViewer,
  mount,
  page,
}) => {
  await using root = await createCorpusHarness();
  await routeTrpc(page, {
    "sessions.me": createCorpusReadResponder("sessions.me", corpusViewer.userId, corpus.reads["sessions.me"]),
    ...serveCorpusProcedures(await root.internalCallerFor(root.ownerId), ["buddy.status"]),
    "settings.getUserSettings": createCorpusReadResponder("settings.getUserSettings", corpusViewer.userId, corpus.reads["settings.getUserSettings"]),
    "settings.listThemes": createCorpusReadResponder("settings.listThemes", corpusViewer.userId, corpus.reads["settings.listThemes"]),
    "settings.getAppSettingsWithOverrides": () => trpcHold<"settings.getAppSettingsWithOverrides">(),
    ...serveCorpusProcedures(await root.internalCallerFor(root.ownerId), READS),
  });
  await mount<typeof WorldInfoLandingStory>(STORY, {});

  await importBook(page, "Clean.json", worldFile(false));
  const toast = page.locator(TOAST);
  await expect(toast).toHaveCount(1);
  for (const field of MALFORMED_FIELDS) {
    await expect(toast).not.toContainText(field);
  }

  await importBook(page, "Eldoria.json", worldFile(true));
  const notice = page.locator(TOAST).filter({ hasText: FIRST_FIELD });
  await expect(notice).toHaveCount(1);
  for (const field of MALFORMED_FIELDS) {
    await expect(notice).toContainText(field);
  }
});
