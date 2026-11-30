// @subject packages/server/src/domain/buddy/persistence/reactions.ts
// @subject packages/server/src/domain/buddy/verbs/loop.ts
// The familiar's kept reaction rows, read and refused at the table itself, through the composed root with the model
// scripted at its HTTP edge. A reaction the database refuses never fails the build it is about: the build lands, its
// notice goes out, the fault reaches the log, and the line falls back to the pool.

import { spawn } from "node:child_process";
import { BUDDY_FOODS, BUDDY_REACTION_COOLDOWN_MS, BUDDY_REACTION_HISTORY_MAX } from "@orb/contracts/buddy";
import type { LogLevel } from "@orb/contracts/settings";
import { buddyReactions } from "@orb/db";
import type { FiniteReplies } from "@orb/testkit/iso";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  freshBuddyDb,
} from "@orb/testkit/node/composed";
import { count, sql } from "drizzle-orm";
import { z } from "zod";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "../verbs/build-run.ts";

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
const USAGE = { promptTokens: 100, completionTokens: 10 };
const LOG_SCAN_LIMIT = 200;
const FAULT_LOG_LEVEL = "error" satisfies LogLevel;
// The trigger's own abort message, which the logged fault carries.
const REFUSED = "model lines refused";
// The error type a stored entry that no longer parses throws, as the logged fault names it.
const SPOILED_ENTRY_FAULT = '"type":"ZodError"';

type Reply = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
// A step the model takes a whole cooldown to answer, as a real build's step takes minutes.
interface Slow {
  readonly slow: Reply;
}
// A structured-output answer: the payload rides the vehicle the request planned, a forced tool call or the JSON text.
interface Payload {
  readonly payload: string;
}

const done = (text: string): Reply => ({ text, toolCalls: [], usage: USAGE });

const bodySchema = z.object({ ["tool_choice"]: z.union([z.string(), z.object({ function: z.object({ name: z.string() }) })]).optional() });
const forcedToolOf = (body: string): string | null => {
  const choice = bodySchema.parse(JSON.parse(body)).tool_choice;
  return choice === undefined || typeof choice === "string" ? null : choice.function.name;
};

interface Edge {
  readonly options: Parameters<typeof createServerHarness>[0];
  readonly sent: string[];
  readonly clock: { advance: (ms: number) => void };
}

function edgeOver(replies: FiniteReplies<Reply | Slow | Payload>): Edge {
  const sent: string[] = [];
  const clock: Edge["clock"] = {
    advance: () => {
      throw new Error("a slow step ran before the case handed the edge its root's clock");
    },
  };
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      const next = replies.take();
      if ("slow" in next) {
        clock.advance(BUDDY_REACTION_COOLDOWN_MS);
        return next.slow;
      }
      if (!("payload" in next)) {
        return next;
      }
      const forced = forcedToolOf(body);
      return forced === null ? done(next.payload) : { text: "", toolCalls: [{ name: forced, argumentsJson: next.payload }], usage: USAGE };
    },
  });
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      sent.push(await request.clone().text());
    }
    return await provider.execute(request);
  };
  return { options: { pluginSpawn: spawn, providerFetch: edge, startJobs: false }, sent, clock };
}

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

async function hatched(root: ServerTestHarness, edge?: Edge): Promise<{ caller: Caller; principal: Awaited<ReturnType<ServerTestHarness["principalFor"]>> }> {
  if (edge !== undefined) {
    edge.clock.advance = (ms): void => {
      root.clock.advance(ms);
    };
  }
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  return { caller, principal: await root.principalFor(member.id) };
}

const buddyNotices = async (caller: Caller): Promise<readonly string[]> =>
  (await caller.notifications.list()).items.flatMap((item) => (item.payload.type.startsWith("buddy-") ? [item.payload.type] : []));

interface LandedUnderFault {
  readonly sent: number;
  readonly notices: readonly string[];
  readonly faults: number;
  readonly reactions: readonly (readonly [string, string])[];
}

// A build that lands while the database refuses every reaction row `refused` matches: a real refusal at the table,
// raised by a trigger, which aborts the row's insert with its own message.
async function landedUnderFault(refused: string): Promise<LandedUnderFault> {
  using replies = finiteReplies("reaction-fault", [{ slow: done("Done.") }, { payload: JSON.stringify({ line: "We did it!" }) }]);
  const edge = edgeOver(replies);
  await using root = await createServerHarness({ ...edge.options, logLevel: FAULT_LOG_LEVEL });
  const { caller, principal } = await hatched(root, edge);
  const { id: sessionId } = await caller.buddy.startSession({ name: "lantern" });
  await root.db.run(
    sql`CREATE TRIGGER refuse_lines BEFORE INSERT ON buddy_reactions WHEN ${sql.raw(refused)} BEGIN SELECT RAISE(ABORT, ${sql.raw(`'${REFUSED}'`)}); END`,
  );
  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Build me a lantern." }))).toMatchObject({ end: "replied" });
  const { reactions } = await caller.buddy.companion();
  return {
    sent: edge.sent.length,
    notices: await buddyNotices(caller),
    faults: root.observability.logLines(LOG_SCAN_LIMIT).filter((line) => line.includes(REFUSED)).length,
    reactions: reactions.map((reaction) => [reaction.event, reaction.source] as const),
  };
}

test("a landed build whose model line the database refuses still lands, sends its notice, logs the fault and says the pool line", SLOW, async () => {
  // The reaction's call reached the model; only its row was refused.
  await expect(landedUnderFault("NEW.source = 'model'")).resolves.toStrictEqual({
    sent: 2,
    notices: ["buddy-build-landed"],
    faults: 1,
    reactions: [
      ["landed", "pool"],
      ["build-started", "pool"],
    ],
  });
});

test("a landed build whose every landed line the database refuses still lands and sends its notice, and logs both faults", SLOW, async () => {
  await expect(landedUnderFault("NEW.event = 'landed'")).resolves.toStrictEqual({
    sent: 2,
    notices: ["buddy-build-landed"],
    faults: 2,
    reactions: [["build-started", "pool"]],
  });
});

test("a landed build whose record the end can no longer read still lands, and logs the reads it lost", SLOW, async () => {
  using replies = finiteReplies("ask-read-fault", [{ slow: done("Done.") }]);
  const edge = edgeOver(replies);
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ ...edge.options, buddyDb: held.db, logLevel: FAULT_LOG_LEVEL });
  const { caller, principal } = await hatched(root, edge);
  const { id: sessionId } = await caller.buddy.startSession({ name: "lantern" });
  // A real fault in the read that decides the end's line and notice: once the build's end is stored, the session's last
  // entry no longer parses.
  await held.db.run(sql`CREATE TRIGGER spoil_last_entry AFTER UPDATE OF outcome ON buddy_builds WHEN NEW.outcome IS NOT NULL BEGIN
    UPDATE buddy_loop_entries SET body = '{}' WHERE branch_id = NEW.branch_id AND seq = (SELECT max(seq) FROM buddy_loop_entries WHERE branch_id = NEW.branch_id);
  END`);

  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Build me a lantern." }))).toMatchObject({ end: "replied" });
  expect(edge.sent).toHaveLength(1);
  // Both reads that follow the stored end, the line's and the notice's, failed and were logged; neither ended the build.
  expect(root.observability.logLines(LOG_SCAN_LIMIT).filter((line) => line.includes(SPOILED_ENTRY_FAULT))).toHaveLength(2);
  expect(await buddyNotices(caller)).toStrictEqual([]);
  await expect(caller.buddy.companion()).resolves.toMatchObject({ reactions: [{ event: "build-started" }] });
});

test("the table itself keeps no more than the history cap, dropping the oldest line", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const { caller } = await hatched(root);
  const stored = async (): Promise<number> => present((await root.db.select({ rows: count() }).from(buddyReactions))[0]).rows;
  const firstAt = root.clock.now();
  for (let index = 0; index < BUDDY_REACTION_HISTORY_MAX; index += 1) {
    await caller.buddy.feed({ food: BUDDY_FOODS[0] });
    root.clock.advance(BUDDY_REACTION_COOLDOWN_MS);
  }
  // Positive control: at the cap every line is still there.
  expect(await stored()).toBe(BUDDY_REACTION_HISTORY_MAX);
  await caller.buddy.feed({ food: BUDDY_FOODS[0] });
  expect(await stored()).toBe(BUDDY_REACTION_HISTORY_MAX);
  const [oldest] = await root.db.select({ at: buddyReactions.at }).from(buddyReactions).orderBy(buddyReactions.at).limit(1);
  expect(oldest?.at).toBe(firstAt + BUDDY_REACTION_COOLDOWN_MS);
});
