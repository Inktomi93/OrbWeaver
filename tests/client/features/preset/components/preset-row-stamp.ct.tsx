// @subject packages/client/src/features/preset/components/preset-library-row.tsx
// A preset's library row says when it was last edited in the one stamp form every lead-word stamp shares: the lead, then the relative
// instant, never the compact column form ("edited 7w", "edited now"). The library is the production one over a corpus root, and the
// preset is made through the production verb.

import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { createTimeLib, UTC_TIME_ZONE } from "@orb/kit/time";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { routeOrbSocket, routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { EDITED_STAMP_LEAD } from "#client/lib/stamp-copy.ts";
import type { PresetActivationStory } from "./_preset-activation-stories.tsx";

const STORY = "tests/client/features/preset/components/_preset-activation-stories/PresetActivationStory";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "preset.list",
  "preset.get",
  "preset.resolveEffective",
  "connection.resolveChatCapability",
  "connection.providersAvailable",
  "connection.list",
] as const;
const STREAM_ROUTES: TrpcRoutes<"stream.attach" | "stream.detach"> = {
  "stream.attach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
  "stream.detach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
};
const PRESET_NAME = "Stamped preset";

// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });

test.use({ viewport: { width: 1280, height: 900 } });

test("a preset row says when it was edited in the shared stamp form", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const preset = await caller.preset.create({ name: PRESET_NAME, kind: "generation" });
  await routeTrpc(page, { ...serveCorpusProcedures(caller, READS), ...STREAM_ROUTES });
  await routeOrbSocket(page, { awaitRooms: [{ channel: "user" }], frames: async () => [] });
  await mount<typeof PresetActivationStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });

  const row = page.locator('[data-slot="list-row-root"]').filter({ has: page.getByRole("button", { name: preset.name, exact: true }) });
  await expect(row.locator('[data-slot="list-row-subtitle"]')).toContainText(`${EDITED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(preset.updatedAt)}`);
});
