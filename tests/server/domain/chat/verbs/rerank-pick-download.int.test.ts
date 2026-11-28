// @subject packages/server/src/domain/chat/verbs/runtime-inference.ts
// Smart's reranker pick on a built-in reranker that has never downloaded: the turn does not wait out the download. It
// answers with the addressed characters in mention order and the rerank-unavailable warning, while the download it
// started carries on for the next turn. Only the model download transport is scripted: the kernel's Hub fetch records
// each request and holds it open; the chat peer answers the replies.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { TurnOutcome } from "@orb/contracts/chat";
import { expect, test } from "@orb/testkit/node";
import { send, smartRoom, warnings } from "./smart-picker.fixtures.ts";

const SMART = { output: "per-speaker", policy: "smart", allowSelfResponses: true } as const;
// The model worker starts its own thread and loads the library before its first Hub request; a loaded box takes seconds.
const MODEL_WORKER_BUDGET_MS = 20_000;

const HOLDING_HUB = `import { appendFileSync } from "node:fs";
const log = new URL(import.meta.url).searchParams.get("log");
export const loadTransformers = (nativeLoad) => nativeLoad();
export const fetch = (input) => {
  appendFileSync(log, (input instanceof Request ? input.url : String(input)) + "\\n");
  return new Promise(() => {});
};
`;

test("a Smart pick on a reranker still downloading degrades at once instead of holding the turn", { tags: ["slow"] }, async () => {
  await using construction = new AsyncDisposableStack();
  const kernelDirectory = await mkdtemp(join(tmpdir(), "orb-rerank-download-"));
  construction.defer(() => rm(kernelDirectory, { recursive: true, force: true }));
  const kernelPath = join(kernelDirectory, "hub-kernel.mjs");
  const logPath = join(kernelDirectory, "hub-fetches.log");
  await writeFile(kernelPath, HOLDING_HUB);
  await writeFile(logPath, "");
  const kernelUrl = pathToFileURL(kernelPath);
  kernelUrl.searchParams.set("log", logPath);
  const room = construction.use(
    await smartRoom({ chat: ["Aria answers.", "Bryn answers."] }, { group: SMART, server: { allowRemoteModels: true, modelKernelModule: kernelUrl.href } }),
  );
  // The owner's rerank lands on the seeded built-in reranker, whose weights are not on disk.
  await room.h.root.app.seedUserConnections(room.h.owner.userId);
  const hubFetches = async (): Promise<readonly string[]> => (await readFile(logPath, "utf8")).split("\n").filter((line) => line !== "");

  let outcome: TurnOutcome | "pending" = "pending";
  const turn = send(room, "aria, bryn: thoughts?").then((settled) => {
    outcome = settled;
  });
  await expect.poll(() => outcome, { timeout: MODEL_WORKER_BUDGET_MS }).not.toBe("pending");
  await turn;
  expect(warnings(room)).toEqual([{ type: "warning", chatId: room.h.chatId, code: "speaker_rerank_unavailable" }]);
  // The pick started the reranker's download for the next turn.
  await expect.poll(async () => (await hubFetches()).length, { timeout: MODEL_WORKER_BUDGET_MS }).toBeGreaterThan(0);
});
