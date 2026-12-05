// @subject packages/client/src/features/discovery/surfaces/corpus-artifact-surface.tsx
// @subject packages/client/src/features/discovery/lib/route-cost.ts
// A model route's cost says where it came from: a figure the providers reported reads as reported, and a figure a
// configured price estimated, in whole or in part, wears the estimate mark and names its estimated share.

import { routeTrpc, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import {
  ROUTE_COST_ESTIMATED,
  ROUTE_COST_ESTIMATED_MARK,
  ROUTE_COST_LEAD,
  ROUTE_COST_REPORTED,
  routeMoney,
} from "#client/features/discovery/lib/route-cost.ts";
import type { CorpusDestinationStory } from "./_corpus-destination-stories.tsx";

const DESTINATION_STORY = "tests/client/features/discovery/surfaces/_corpus-destination-stories/CorpusDestinationStory";
const SERVED = [...SECTION_PROCEDURES, ...SHELL_MOUNT_PROCEDURES];
const COST_USD = 0.5;
const SHARE_USD = 0.2;

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

const CASES = [
  { why: "reported by its providers", estimatedCostUsd: 0, reads: `${routeMoney(COST_USD)}, ${ROUTE_COST_REPORTED}` },
  { why: "estimated in whole", estimatedCostUsd: COST_USD, reads: `${ROUTE_COST_ESTIMATED_MARK}${routeMoney(COST_USD)}, ${ROUTE_COST_ESTIMATED}` },
  {
    why: "estimated in part",
    estimatedCostUsd: SHARE_USD,
    reads: `${ROUTE_COST_ESTIMATED_MARK}${routeMoney(COST_USD)}, ${ROUTE_COST_ESTIMATED_MARK}${routeMoney(SHARE_USD)} of it ${ROUTE_COST_ESTIMATED}`,
  },
] as const;

for (const { why, estimatedCostUsd, reads } of CASES) {
  test(`a model route's cost ${why} says so`, async ({ mount, page }) => {
    await using root = await createCorpusHarness();
    const caller = await root.internalCallerFor(root.ownerId);
    const [route] = await caller.discovery.modelRouting();
    if (route === undefined) {
      throw new Error("The corpus has no model routes");
    }
    await routeTrpc(page, serveCorpusProcedures(caller, SERVED));
    await mount<typeof CorpusDestinationStory>(DESTINATION_STORY, {
      open: "artifact",
      destination: { kind: "modelroute", route: { ...route, costUsd: COST_USD, estimatedCostUsd } },
    });
    await expect(page.getByText(new RegExp(`^${ROUTE_COST_LEAD}`, "u")).first()).toHaveText(`${ROUTE_COST_LEAD} ${reads}`);
  });
}
