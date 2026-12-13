// @subject packages/client/src/features/discovery/surfaces/corpus-artifact-surface.tsx
// @subject packages/client/src/features/discovery/components/corpus-artifact-context.tsx
// @subject packages/client/src/features/discovery/components/corpus-home-insights.tsx
// @subject packages/client/src/features/discovery/lib/route-cost.ts
// @subject packages/server/src/domain/discovery/verbs/economics-insights.ts
// A model route's cost says where it came from on every readout that prints it: the opened route, its evidence tab and
// the Corpus overview's routing summary. A figure the provider reported reads as reported, and a figure the route's
// declared price estimated, in whole or in part, wears the estimate mark and names its estimated share. The route is
// the server's own, built from real turns on a metered route; only the providers' bytes are scripted.

import { ownFunderOf } from "@orb/contracts/identity";
import { routeTrpc, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { meteredRoom, seedCharacterDistillations } from "@orb/testkit/node/composed";
import { ROUTE_COST_ESTIMATED, ROUTE_COST_LEAD, ROUTE_COST_REPORTED, routeMoney } from "#client/features/discovery/lib/route-cost.ts";
import { ESTIMATE_MARK } from "#client/lib/estimate-mark.ts";
import type { CorpusDestinationContextStory, CorpusDestinationStory } from "./_corpus-destination-stories.tsx";
import type { CorpusCoverageStory } from "./_coverage-stories.tsx";

const DESTINATION_STORY = "tests/client/features/discovery/surfaces/_corpus-destination-stories/CorpusDestinationStory";
const CONTEXT_STORY = "tests/client/features/discovery/surfaces/_corpus-destination-stories/CorpusDestinationContextStory";
const OVERVIEW_STORY = "tests/client/features/discovery/surfaces/_coverage-stories/CorpusCoverageStory";
// The overview also reads the library's analysis passes, which the section reads leave out.
const SERVED = [
  ...SECTION_PROCEDURES,
  ...SHELL_MOUNT_PROCEDURES,
  "discovery.imageFacets",
  "discovery.corpusProjection",
  "discovery.duplicateCharacters",
] as const;
const CALL = { promptTokens: 10, completionTokens: 20 } as const;
// A whole dollar the provider reports, beside a call it reports no money for, which the declared price charges.
const REPORTED_USD = 1;
// What the estimated route charges that call, at one cent per input token and two per output token: 10 x 0.01 + 20 x 0.02.
const ESTIMATED_USD = 0.5;
const REPORTED_CALL = { ...CALL, costUsd: REPORTED_USD } as const;

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

const CASES = [
  { why: "reported by its provider", calls: [REPORTED_CALL], cost: routeMoney(REPORTED_USD), origin: ROUTE_COST_REPORTED },
  { why: "estimated in whole", calls: [CALL], cost: `${ESTIMATE_MARK}${routeMoney(ESTIMATED_USD)}`, origin: ROUTE_COST_ESTIMATED },
  {
    why: "estimated in part",
    calls: [REPORTED_CALL, CALL],
    cost: `${ESTIMATE_MARK}${routeMoney(REPORTED_USD + ESTIMATED_USD)}`,
    origin: `${ESTIMATE_MARK}${routeMoney(ESTIMATED_USD)} of it ${ROUTE_COST_ESTIMATED}`,
  },
] as const;

for (const { why, calls, cost, origin } of CASES) {
  test(`a model route's cost ${why} says so on the route, its evidence and the overview`, async ({ mount, page }) => {
    await using room = await meteredRoom();
    const [character] = room.characters;
    if (character === undefined) {
      throw new Error("the metered room has no character");
    }
    // A route is a character's genre and a model, so the character's genre is distilled first.
    await seedCharacterDistillations(room.root, {
      signal: new AbortController().signal,
      ownerId: room.owner.userId,
      funderUserId: ownFunderOf(room.owner),
      characterId: character.id,
    });
    for (const call of calls) {
      await room.reply("reported", call);
    }
    const [route, ...others] = await room.caller.discovery.modelRouting();
    if (route === undefined || others.length > 0) {
      throw new Error("the metered room must route through exactly one model route");
    }
    await routeTrpc(page, serveCorpusProcedures(room.caller, SERVED));
    const destination = { kind: "modelroute", route } as const;

    const opened = await mount<typeof CorpusDestinationStory>(DESTINATION_STORY, { open: "artifact", destination });
    await expect(opened.getByText(new RegExp(`^${ROUTE_COST_LEAD}`, "u")).first()).toHaveText(`${ROUTE_COST_LEAD} ${cost}, ${origin}`);
    await opened.unmount();

    const evidence = await mount<typeof CorpusDestinationContextStory>(CONTEXT_STORY, { destination });
    await expect(evidence.getByText(`${ROUTE_COST_LEAD} ${origin}.`)).toHaveCount(1);
    await evidence.unmount();

    const overview = await mount<typeof CorpusCoverageStory>(OVERVIEW_STORY, {});
    await expect(overview.getByText(`${cost} recorded across`)).toHaveCount(1);
  });
}
