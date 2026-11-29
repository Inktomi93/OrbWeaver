// @subject packages/client/src/features/stats/components/analytics-personas-tab.tsx
// The Personas tab's breakdown rows tell two played personas that share a name apart with the persona list's stamp, and a persona
// whose name is its own keeps it bare. The tab is the production Insights contribution over a server root's persona reads.

import { testId } from "@orb/client/lib";
import { createCharacterSchema } from "@orb/contracts/character";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { ANALYTICS_PERSONAS_NAME } from "#client/features/stats/lib/analytics-names.ts";
import type { PersonasTabStory } from "./_personas-tab-stories.tsx";

const STORY = "tests/client/features/stats/components/_personas-tab-stories/PersonasTabStory";
const SHARED = "Tamsin";
const OWN = "Rowan";
const QUALIFIER = '[data-slot="list-row-title-qualifier"]';

test.use({ viewport: { width: 1280, height: 1000 } });

test("two played personas that share a name carry distinct stamps in the breakdown, and a unique name stays bare", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const owner = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  const character = await caller.character.create({ input: createCharacterSchema.parse({ handle: "drover", name: "Drover", description: "A drover." }) });
  for (const name of [SHARED, SHARED, OWN]) {
    const persona = await caller.persona.create({ input: { name, description: "Plays." } });
    await root.services.chat.startChat({ principal: owner, characterIds: [character.id], anchorPersonaId: persona.id });
  }
  await routeTrpc(page, serveCorpusProcedures(caller, ["sessions.me", "settings.getUserSettings", "stats.personaUsage", "persona.list"]));
  await mount<typeof PersonasTabStory>(STORY, {});

  const rows = page.getByTestId(testId("analyticsPersonasTab")).getByRole("list", { name: ANALYTICS_PERSONAS_NAME, exact: true }).getByRole("listitem");
  const shared = rows.filter({ hasText: SHARED });
  await expect(shared).toHaveCount(2);
  await expect(shared.locator(QUALIFIER)).toHaveCount(2);
  const stamps = await shared.locator(QUALIFIER).allTextContents();
  expect(new Set(stamps).size).toBe(2);
  const own = rows.filter({ hasText: OWN });
  await expect(own).toHaveCount(1);
  await expect(own.locator(QUALIFIER)).toHaveCount(0);
});
