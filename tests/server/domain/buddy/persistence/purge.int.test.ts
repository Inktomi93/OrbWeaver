// Deleting a buddy leaves no footprint (D362): every buddy-database table holds no row of its user afterwards, drafts
// and the chat record included, while another user's rows stay. The tables are read off the schema module itself, so a
// table added later is checked here without an edit. Storage-subject suite: a deleted buddy has no production read
// left to show its rows are gone. Red: a purge that skips a table leaves that table's rows.
// @subject packages/server/src/domain/buddy/persistence/workspace.ts
// @subject packages/server/src/domain/buddy/verbs/delete.ts
// @subject packages/db/src/buddy/schema.ts

import type { AgentAction, Principal } from "@orb/contracts/identity";
import { BUDDY_TASK } from "@orb/contracts/inference";
// biome-ignore lint/performance/noNamespaceImport: the denominator is every buddy-database table, including future tables that named imports would omit.
import * as buddySchema from "@orb/db/buddy-schema";
import type { BuddyBranchId, UserId } from "@orb/kit/ids";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  freshBuddyDb,
} from "@orb/testkit/node/composed";
import { eq, getTableName, is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "../verbs/build-run.ts";

const GRANTS = ["propose", "settings"] as const satisfies readonly AgentAction[];

// Every buddy-database table that names its owner, with that column.
const OWNED_TABLES = Object.values(buddySchema).flatMap((value) => {
  if (!is(value, SQLiteTable)) {
    return [];
  }
  const owner = getTableConfig(value).columns.find((column) => column.name === "owner_user_id");
  return owner === undefined ? [] : [{ table: value, owner }];
});

test("deleting a buddy leaves no row of its user in any buddy table, and another user's rows stay", async () => {
  using replies = finiteReplies(
    "purge",
    [1, 2, 3, 4].map((n) => ({ text: `Reply ${String(n)}.`, toolCalls: [] })),
  );
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });

  // A buddy with a session that holds a file and a build, a waiting draft, and a chat record.
  const busyBuddy = async (harness: ServerTestHarness): Promise<{ readonly principal: Principal; readonly delete: () => Promise<void> }> => {
    const member = await harness.actor();
    const principal = await harness.principalFor(member.id);
    const caller = await harness.internalCallerFor(member.id);
    await caller.buddy.hatch({ connectionId: await buddyModel(caller) });
    await caller.buddy.setGrants({ actions: [...GRANTS] });
    const connection = await harness.services.connection.create({
      principal,
      providerId: "custom-openai",
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      allowBackground: true,
      declared: {
        kind: "generation",
        generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
        features: { detectServer: false },
      },
    });
    await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
    const sessionId: BuddyBranchId = (await caller.buddy.startSession({ name: "purge" })).id;
    await harness.services.buddy.runWorkbench({ principal, sessionId, script: "printf 'x' > a.txt" });
    builtResult(await runBuild(root, principal, { sessionId, text: "Hello." }));
    const draft = await harness.services.buddy.writeDraft({
      principal,
      kind: "settings",
      value: { changes: [{ section: "chat", key: "enterSends", value: false }] },
    });
    expect(draft).toMatchObject({ kind: "stored" });
    await caller.buddy.chat({ text: "Hi." });
    return { principal, delete: () => caller.buddy.delete() };
  };
  const rowsOf = async (userId: UserId): Promise<Readonly<Record<string, number>>> => {
    const counts: Record<string, number> = {};
    for (const { table, owner } of OWNED_TABLES) {
      counts[getTableName(table)] = (await held.db.select().from(table).where(eq(owner, userId))).length;
    }
    return counts;
  };
  const filled = (counts: Readonly<Record<string, number>>): readonly string[] =>
    Object.entries(counts)
      .filter(([, count]) => count > 0)
      .map(([name]) => name)
      .toSorted();

  const mine = await busyBuddy(root);
  const theirs = await busyBuddy(root);
  // The positive control: the rows this case can produce are there before the delete, drafts and chat included.
  const before = filled(await rowsOf(mine.principal.userId));
  expect(before).toEqual(
    expect.arrayContaining([getTableName(buddySchema.buddyDrafts), getTableName(buddySchema.buddyChatEntries), getTableName(buddySchema.buddyBuilds)]),
  );

  await mine.delete();
  expect(filled(await rowsOf(mine.principal.userId))).toEqual([]);
  expect(filled(await rowsOf(theirs.principal.userId))).toEqual(before);
});
