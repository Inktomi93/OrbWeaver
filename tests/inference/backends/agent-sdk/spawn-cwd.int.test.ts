// @subject packages/inference/src/backends/agent-sdk/translate.ts
// The working directory an agent-sdk spawn starts in. The runtime tells the model its working directory and whether it
// is a git repository or worktree, so a spawn that inherits the server's own cwd hands a roleplay model the install path
// and the repository state. Every spawn starts in one empty directory the server owns, so those bytes are fixed and cache.
import { readdirSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { cwd as serverCwd } from "node:process";
import { toChatRequest } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario, seedRecallRoom } from "@orb/testkit/node/composed";
import { conformanceRoot } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";
import { FINISHED_TURN, MODEL } from "./turn.fixtures.ts";

// Whether `path` lies inside `root` (or is it).
function inside(root: string, path: string): boolean {
  const from = relative(root, path);
  return !(from.startsWith("..") || isAbsolute(from));
}

test("every turn spawns in one empty server-owned directory outside the server's own working directory", { tags: "slow" }, async () => {
  await using edge = physicalSdkScenario({ frames: [...FINISHED_TURN] });
  await using root = await conformanceRoot({ sdkSpawn: edge.spawn });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const connection = await wireConnection(root, { task: "chat", providerId: "claude-sub", model: MODEL, api: "agent-sdk" });
  for (const text of ["First.", "Second."]) {
    await root.app.runtime.executor.runChatTurn(
      toChatRequest({
        history: [{ role: "user", content: [{ type: "text", text }] }],
        params: {},
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        connection,
        chatId,
        signal: new AbortController().signal,
      }),
    );
  }
  expect(edge.cwds).toHaveLength(2);
  const [cwd, again] = edge.cwds;
  if (cwd === undefined) {
    throw new Error("the spawn named no working directory, so the runtime starts in the server's own");
  }
  // One path for every turn, so the runtime's report of it is the same bytes each time.
  expect(again).toBe(cwd);
  expect(inside(serverCwd(), cwd)).toBe(false);
  // Empty: the runtime has nothing there to report or read.
  expect(readdirSync(cwd)).toEqual([]);
});
