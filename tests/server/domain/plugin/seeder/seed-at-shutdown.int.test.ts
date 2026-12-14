// A sign-in queues the new user's seeds as detached work. A root that shuts down right after the sign-in still runs the
// showcase seed inside the plugin lifecycle, so the seed lands instead of failing on a closed lifecycle.
// @subject packages/server/src/entry/compose/services.ts
// @subject packages/server/src/domain/plugin/seeder/showcase.ts

import type { LogLevel } from "@orb/contracts/settings";
import { SHOWCASE_PLUGIN_SLUGS } from "@orb/showcase-plugins";
import { nonEmpty, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { AuthModeRoot, SignedIn } from "@orb/testkit/node/auth";
import { createAuthModeRoot, mintMember, signIn } from "@orb/testkit/node/auth";
import { requireShowcaseBundle } from "@orb/testkit/node/composed";

// The seeder reports a landed pass at info, so the root logs at info to show both outcomes.
const SEED_LOG_LEVEL = "info" satisfies LogLevel;
const SEEDED = "plugin: seeded the showcase plugins";
const FAILED = "plugin: showcase-plugin seed failed";

// The root closes as this returns, with the sign-in's seeds still queued.
async function signInThenClose(): Promise<{ readonly root: AuthModeRoot; readonly member: SignedIn }> {
  // A public peer, so the member's own sign-in is the request that queues the seed, not the owner fallback.
  await using root = await createAuthModeRoot("local", { logLevel: SEED_LOG_LEVEL, physicalPeer: () => PUBLIC_PEER_ADDRESS });
  return { root, member: await signIn(root, await mintMember(root)) };
}

test("a root that shuts down right after a sign-in lands the queued showcase seed and logs no seed failure", async () => {
  await requireShowcaseBundle(SHOWCASE_PLUGIN_SLUGS[0]);
  const { root, member } = await signInThenClose();
  const lines = root.observability.logLines().filter((line) => line.includes(member.userId));
  expect(lines.some((line) => line.includes(SEEDED))).toBe(true);
  expect(nonEmpty(lines).filter((line) => line.includes(FAILED))).toEqual([]);
});
