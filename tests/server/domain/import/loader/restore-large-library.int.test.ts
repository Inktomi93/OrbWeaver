// A restore into a library whose history spans more activity buckets than one SQLite statement can bind settles
// its stats: the post-import rebuild writes every bucket of the owner's timeline, and the restore succeeds.
// @subject packages/server/src/domain/import/loader/workload-drivers.ts
// @subject packages/server/src/domain/stats/persistence/rebuild-from-canon.ts

import { createCharacterSchema } from "@orb/contracts/character";
import type { CharacterHandle } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { CALENDAR_BUCKET_MS } from "@orb/kit/time";
import { buildChatBundleFile, parseChatBundleFile } from "@orb/server/primitives/serde/chat-bundle";
import { FROZEN_AT_MS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { exportLibrary, restoreBundle, signedInBox, transcriptFile } from "@orb/testkit/node/composed";

const HANDLE = castId<CharacterHandle>("archivist");
// One turn per quarter-hour bucket. A daily_stats row binds 23 values, so past 32,766 / 23 buckets one insert of the
// whole timeline exceeds SQLite's bound-variable cap; this history is past it.
const BUCKETS = 1500;

/** One room whose turns each land in a bucket of their own, written through the production chat import door. */
async function seedLongHistory(root: ServerTestHarness): Promise<void> {
  await root.services.character.create({
    principal: await root.principalFor(root.ownerId),
    input: createCharacterSchema.parse({ handle: HANDLE, name: "Archivist", description: "An archivist keeps every hour on record." }),
  });
  const lines = Array.from({ length: BUCKETS }, (_, index) => ({ role: "user" as const, content: `Entry ${index}.` }));
  const file = transcriptFile({ characterHandles: [HANDLE], lines });
  const parsed = parseChatBundleFile(file.bytes);
  if (!parsed.ok) {
    throw new Error(`the transcript builder wrote a chat file production refuses: ${parsed.reason}`);
  }
  const spread = {
    ...parsed.value,
    messages: parsed.value.messages.map((message, index) => ({ ...message, createdAt: FROZEN_AT_MS + index * CALENDAR_BUCKET_MS })),
  };
  const chat = root.app.portability.find((entity) => entity.kind === "chat");
  if (chat === undefined) {
    throw new Error("production composition has no chat portability descriptor");
  }
  const outcome = await chat.importFile(root.ownerId, { filename: file.filename, bytes: buildChatBundleFile(spread) });
  expect(outcome).toMatchObject({ ok: true, created: true });
}

test("a settings backup restores into a library whose timeline is past one statement's bound variables", { tags: ["slow"] }, async () => {
  await using box = await signedInBox();
  await seedLongHistory(box);
  const backup = await exportLibrary(box, ["user-settings"]);

  const outcome = await restoreBundle(box, backup);
  const caller = await box.internalCallerFor(box.ownerId);
  const active = (await caller.stats.timeseries({})).filter((bucket) => bucket.userTurns > 0);

  expect({ outcome, buckets: active.length }).toEqual({ outcome: { status: "succeeded", skipped: 0, failed: 0 }, buckets: BUCKETS });
});
