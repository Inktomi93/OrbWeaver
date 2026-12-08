// @subject packages/inference/src/capability/sources/curated/google.ts
// Gemini 4 thinking against the live service, through the composed root and the curated rows: a picked level rides as
// `thinkingLevel` and the thought summary comes back, and `xhigh` on Hydrogen is accepted where Carbon would answer 400.
// Tagged `live`, so only `E2E_LIVE=1` runs it, and it skips naming the key it looked for when none is set. It spends a
// fraction of a cent on the cheapest Gemini 4 model.
import { WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatResult } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";
import { keyFromNames, keyNamesOf, noKeyReason, resolveHost } from "./live-key.fixtures.ts";

const KEY_NAMES = keyNamesOf("google");
const KEY = keyFromNames(KEY_NAMES);
const NO_KEY_REASON = noKeyReason("Gemini", KEY_NAMES);
const MODEL = "gemini-4-hydrogen";
// Below what `xhigh` thinks, so the turn also carries the cap note; small enough to keep the probe cheap.
const SMALL_CAP = 1024;
const LIVE_TIMEOUT_MS = 120_000;

test("Gemini 4 Hydrogen takes a picked level, returns a thought summary, and accepts xhigh", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({ skip }) => {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  await using root = await createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model: MODEL, key: KEY });
  const turnAt = (params: UserIntent): Promise<ChatResult> =>
    root.app.runtime.executor.runChatTurn({
      connection: transcriptConnection(connection),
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
