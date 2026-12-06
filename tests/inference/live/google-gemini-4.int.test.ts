// @subject packages/inference/src/capability/sources/curated/google.ts
// Gemini 4 thinking against the live service, through the composed root and the curated rows: a picked level rides as
// `thinkingLevel` and the thought summary comes back, and `xhigh` on Hydrogen is accepted where Carbon would answer 400.
// Tagged `live`, so only `E2E_LIVE=1` runs it, and it skips naming the key it looked for when none is set. It spends a
// fraction of a cent on the cheapest Gemini 4 model.
import { lookup } from "node:dns/promises";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatResult } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { operatorKey, PROVIDER_KEY_NAMES_BY_PROVIDER, readMainEnv } from "@orb/tooling/floor/process/operator-keys";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const KEY_NAMES = PROVIDER_KEY_NAMES_BY_PROVIDER.google;
const KEY = KEY_NAMES.map((name) => operatorKey(name, readMainEnv())).find((key) => key !== null) ?? null;
const NO_KEY_REASON = `no Gemini key: ${KEY_NAMES.join(" and ")} is set in neither the environment nor the main checkout's env file`;
const MODEL = "gemini-4-hydrogen";
// Below what `xhigh` thinks, so the turn also carries the cap note; small enough to keep the probe cheap.
const SMALL_CAP = 1024;
const LIVE_TIMEOUT_MS = 120_000;

async function resolveHost(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true })).map((entry) => entry.address);
}

test("Gemini 4 Hydrogen takes a picked level, returns a thought summary, and accepts xhigh", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({ skip }) => {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  await using root = await createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model: MODEL, key: KEY });
  const turnAt = (params: UserIntent): Promise<ChatResult> =>
    root.app.runtime.executor.runChatTurn({
      api: "google-generative-ai",
      connection,
      signal: new AbortController().signal,
      params,
      systemPrompt: { static: "Answer with the final number only.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "How many primes are there between 1000 and 1100?" }] }],
    });

  // A counting task, so even the low level thinks long enough to return a summary; the cap leaves it room to.
  const low = await turnAt({ effort: "low", maxOutputTokens: 8192 });
  expect(low.appliedEffort).toBe("low");
  expect(low.reasoning.length).toBeGreaterThan(0);

  // The vendor takes the level; the reply may end empty at the small cap, which the note names.
  const xhigh = await turnAt({ effort: "xhigh", maxOutputTokens: SMALL_CAP });
  expect(xhigh.appliedEffort).toBe("xhigh");
  expect(xhigh.events.flatMap((event) => (event.kind === "warning" ? [event.code] : []))).toContain(WARNING_CODE.effortMayFillOutputCap);
});
