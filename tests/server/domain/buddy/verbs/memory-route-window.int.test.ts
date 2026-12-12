// @subject packages/server/src/domain/buddy/verbs/memory.ts
// A session's memory extraction cuts its source to the window of the route it is sent on. On a row whose own server
// carries tools on Responses in a large window and answers chat completions without tools in a small one, the build's
// steps go to Responses and the extraction, which offers no tools, goes to chat completions. The source it reads is
// the newest lines that fit half of that smaller window, so the request is not one the provider refuses as past it.

import { spawn } from "node:child_process";
import { BUDDY_MEMORY_KINDS } from "@orb/contracts/buddy";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { BUDDY_MEMORY_IDLE_MS } from "#server/domain/buddy/substrate/memory.ts";
import type { EdgeReply } from "../split-row.ts";
import { hatchOnSplitRow, planEdge } from "../split-row.ts";
import { builtResult, runBuild } from "./build-run.ts";

const USAGE = { promptTokens: 100, completionTokens: 10 };
const FIRST_MARK = "FIRSTLEDGER";
const SECOND_MARK = "SECONDLEDGER";
const FIRST_REPLY = "Made the first ledger.";
const SECOND_REPLY = "Made the second ledger.";
const FACT = { kind: BUDDY_MEMORY_KINDS[0], text: "Keeps ledgers of embers." };
/** A message past half of the small route's window, far inside half of the large one: two of them overflow the small source. */
const longText = (mark: string): string => `${mark} ${"ember keepers carried the ledger across the pass ".repeat(300)}`;

const text = (reply: string): EdgeReply => ({ on: "/responses", reply: { kind: "text", text: reply } });
const chatText = (reply: string): EdgeReply => ({ on: "/chat/completions", reply: { text: reply, toolCalls: [], usage: USAGE } });

// Red on a read of the tool route's window: the extraction's source keeps the first, long message, as the large window
// would hold it.
test("a memory extraction reads the newest lines that fit the window of the route it is sent on", { tags: ["slow"], timeout: 240_000 }, async () => {
  using plan = finiteReplies<EdgeReply>("memory-route-window", [text(FIRST_REPLY), text(SECOND_REPLY), chatText(JSON.stringify({ facts: [FACT] }))]);
  const edge = planEdge(plan);
  await using root = await createServerHarness({ providerFetch: edge.providerFetch, pluginSpawn: spawn, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await hatchOnSplitRow(caller, ["workspace-write", "build", "test-run"], { structured: true });
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { reactions: false } });
  await caller.buddy.setMemoryOn({ on: true });
  const principal = await root.principalFor(member.id);
  const sessionId = (await caller.buddy.startSession({ name: "memory" })).id;
  edge.arm();

  for (const message of [longText(FIRST_MARK), longText(SECOND_MARK)]) {
    builtResult(await runBuild(root, principal, { sessionId, text: message }));
  }
  root.timers.advance(BUDDY_MEMORY_IDLE_MS);
  await root.settleBackground();

  expect(edge.sent.map(({ path }) => path)).toEqual(["/responses", "/responses", "/chat/completions"]);
  // The extraction ran and its fact is the user's to keep.
  expect((await caller.buddy.listMemories()).map(({ kind, text: fact }) => ({ kind, text: fact }))).toEqual([FACT]);
  const source = JSON.stringify(edge.sent[2]?.body);
  // The newest line fits the small route's source, and the long messages before it do not.
  expect(source).toContain(SECOND_REPLY);
  expect(source).not.toContain(SECOND_MARK);
  expect(source).not.toContain(FIRST_MARK);
});
