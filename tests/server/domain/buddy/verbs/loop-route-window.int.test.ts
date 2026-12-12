// @subject packages/server/src/domain/buddy/verbs/loop.ts
// A build's compaction turn and the restatement step after it are sized on the route each is sent on. On a row whose
// own server carries tools on Responses in a large window and answers chat completions without tools in a small one, the
// build's tool steps go to Responses, while the compaction turn and the restatement step, which offer no tools, go to
// chat completions. The compaction's copy is trimmed to the small window, and the restatement's reply cap is room inside it.

import { spawn } from "node:child_process";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { EdgeReply } from "../split-row.ts";
import { CHAT_ROUTE_WINDOW, fieldOf, hatchOnSplitRow, planEdge } from "../split-row.ts";
import { builtResult, compactionSummaryOf, runBuild } from "./build-run.ts";

const USAGE = { promptTokens: 100, completionTokens: 10 };
/** What a trimmed tool result reads as in a copy. */
const TRIMMED_MARK = "trimmed from this copy";
/** A bash step whose output is a few thousand tokens: three of them are past half of the small window, far below half of the large one. */
const BIG_OUTPUT = "seq 1 1500";

const bashStep = (): EdgeReply => ({ on: "/responses", reply: { kind: "tool-call", name: "bash", arguments: JSON.stringify({ script: BIG_OUTPUT }) } });
const text = (reply: string): EdgeReply => ({ on: "/responses", reply: { kind: "text", text: reply } });
const chatText = (reply: string): EdgeReply => ({ on: "/chat/completions", reply: { text: reply, toolCalls: [], usage: USAGE } });

// Red on a read of the tool route's window: the compaction copy keeps every result whole and the restatement asks for a
// reply cap sized for the large window.
test("a compaction turn and a restatement step are cut to the window of the route they are sent on", { tags: ["slow"], timeout: 180_000 }, async () => {
  using plan = finiteReplies<EdgeReply>("loop-route-window", [
    bashStep(),
    bashStep(),
    bashStep(),
    text("Printed three runs."),
    chatText(JSON.stringify(compactionSummaryOf("stop."))),
    chatText("Goal: print runs. Next step: finish."),
    text("Finished."),
  ]);
  const edge = planEdge(plan);
  await using root = await createServerHarness({ providerFetch: edge.providerFetch, pluginSpawn: spawn, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await hatchOnSplitRow(caller, ["workspace-write", "build", "test-run"], { structured: true });
  // A landed build's line is a model call of its own, which this script does not spend.
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { reactions: false } });
  const principal = await root.principalFor(member.id);
  const sessionId = (await caller.buddy.startSession({ name: "loop" })).id;
  edge.arm();

  builtResult(await runBuild(root, principal, { sessionId, text: "Print the numbers." }));
  await caller.buddy.compact({ sessionId });
  builtResult(await runBuild(root, principal, { sessionId, text: "Carry on." }));

  expect(edge.sent.map(({ path }) => path)).toEqual([
    "/responses",
    "/responses",
    "/responses",
    "/responses",
    "/chat/completions",
    "/chat/completions",
    "/responses",
  ]);
  const [, , , lastTool, compaction, restatement] = edge.sent;
  // The tool route's window holds the record whole.
  expect(JSON.stringify(present(lastTool).body)).not.toContain(TRIMMED_MARK);
  // The compaction turn reads the record at the small route's window, so its copy trims the early results.
  expect(JSON.stringify(present(compaction).body)).toContain(TRIMMED_MARK);
  // The restatement's reply is room inside the small route's window, never a cap sized for the large one.
  const cap = fieldOf(present(restatement).body, "max_tokens");
  expect(cap).toBeTypeOf("number");
  expect(Number(cap)).toBeLessThan(CHAT_ROUTE_WINDOW);
});
