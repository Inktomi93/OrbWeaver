// @subject packages/server/src/domain/sessions/persistence/sessions.ts
// A login's session row carries the injected clock at the login in every stamp, the last-seen stamp included.
import { sessions } from "@orb/db";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createAuthModeRoot, mintMember, signIn } from "@orb/testkit/node/auth";
import { INTERNAL_CALLER_USER_AGENT } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";

const STEP_MS = 60_000;

test("a login's session row is stamped with the clock at the login", async () => {
  await using root = await createAuthModeRoot("local", { physicalPeer: () => PUBLIC_PEER_ADDRESS });
  const member = await mintMember(root);
  root.clock.advance(STEP_MS);
  const at = root.clock.now();

  await signIn(root, member);

  // `signIn` also admits the member through the harness's own session, which this login did not write.
  const rows = await root.db
    .select({ createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt, userAgent: sessions.userAgent })
    .from(sessions)
    .where(eq(sessions.userId, member.userId));
  const loggedIn = rows.filter((row) => row.userAgent !== INTERNAL_CALLER_USER_AGENT).map(({ createdAt, lastSeenAt }) => ({ createdAt, lastSeenAt }));
  expect(loggedIn).toEqual([{ createdAt: at, lastSeenAt: at }]);
});
