// @subject packages/client/src/features/notifications/lib/notification-delivery-section.tsx
// Entry: the production Settings list and search over the composed config-section registry, the corpus root's own reads, and the
// auth config the deployment serves. Layer: CT, because the subject is what the search offers a viewer: the one `when` gate must
// drop the Shared chats rows from search together with their section, or a hit scrolls to nothing. Red: the shared-chat kinds
// still indexed on a deployment that seats one human, or hidden on one that seats several.
import { routeAuthConfig, routeTrpc, serveCorpusProcedures, trpcHold } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusReadResponder } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Locator } from "@playwright/test";
import { CONFIG_SEARCH_NAME } from "#client/features/config/lib/config-control-names.ts";
import { DELIVERY_GROUPS, deliveryKindLabel } from "#client/features/notifications/lib/notification-delivery-model.ts";
import type { ConfigListStory } from "./_list-stories.tsx";

const SHARED_KINDS = DELIVERY_GROUPS.filter((group) => group.gate === "multi-human").flatMap((group) => group.kinds);
const OTHER_KIND = "plugin-disabled";

let root: Awaited<ReturnType<typeof createCorpusHarness>>;
test.beforeAll(async () => {
  root = await createCorpusHarness();
});

test.afterAll(async () => {
  await root[Symbol.asyncDispose]();
});

function describeSearch(multiHumanCapable: boolean, verdict: string, expectHits: (hits: Locator, noMatch: Locator) => Promise<void>): void {
  test.describe(multiHumanCapable ? "a deployment that seats several people" : "a deployment that seats one person", () => {
    test.beforeEach(async ({ corpus, corpusViewer, mount, page }) => {
      const overridesHold = trpcHold<"settings.getAppSettingsWithOverrides">();
      await page.emulateMedia({ reducedMotion: "reduce" });
      await routeAuthConfig(page, { ...corpus.auth.signedInConfig, multiHumanCapable });
      await routeTrpc(page, {
        "sessions.me": createCorpusReadResponder("sessions.me", corpusViewer.userId, corpus.reads["sessions.me"]),
        ...serveCorpusProcedures(await root.internalCallerFor(root.ownerId), ["buddy.status"]),
        "settings.getUserSettings": createCorpusReadResponder("settings.getUserSettings", corpusViewer.userId, corpus.reads["settings.getUserSettings"]),
        "settings.listThemes": createCorpusReadResponder("settings.listThemes", corpusViewer.userId, corpus.reads["settings.listThemes"]),
        "settings.getAppSettingsWithOverrides": () => overridesHold,
        ...serveCorpusProcedures(await root.internalCallerFor(root.ownerId), [
          "persona.list",
          "regex.countScripts",
          "regex.listScripts",
          "worldInfo.countBooks",
          "worldInfo.listBooksWithUsage",
          "rosterPreset.count",
          "rosterPreset.list",
          "wordLists.count",
          "wordLists.list",
          "plugin.list",
        ]),
      });
      await mount<typeof ConfigListStory>("tests/client/features/config/surfaces/_list-stories/ConfigListStory", {});
    });

    test("a kind every deployment receives is a search hit", async ({ page }) => {
      await page.getByRole("combobox", { name: CONFIG_SEARCH_NAME }).fill(deliveryKindLabel(OTHER_KIND));
      await expect(page.getByRole("option", { name: new RegExp(RegExp.escape(deliveryKindLabel(OTHER_KIND)), "u") }).first()).toBeVisible();
    });

    test(`the shared-chat kinds ${verdict}`, async ({ page }) => {
      const search = page.getByRole("combobox", { name: CONFIG_SEARCH_NAME });
      for (const kind of SHARED_KINDS) {
        await search.fill(deliveryKindLabel(kind));
        await expect(search).toHaveValue(deliveryKindLabel(kind));
        await expectHits(
          page.getByRole("option", { name: new RegExp(RegExp.escape(deliveryKindLabel(kind)), "u") }),
          // The live region answers a search with no match, so a settled absence is the answer arriving, not a slow list.
          page.getByRole("status").filter({ hasText: deliveryKindLabel(kind) }),
        );
      }
    });
  });
}

describeSearch(false, "are not search hits", async (hits, noMatch) => {
  await expect(noMatch).toBeVisible();
  await expect(hits).toHaveCount(0);
});
describeSearch(true, "are search hits", async (hits) => {
  await expect(hits.first()).toBeVisible();
});
