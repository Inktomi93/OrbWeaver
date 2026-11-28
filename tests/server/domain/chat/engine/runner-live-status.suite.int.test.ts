// @subject packages/server/src/domain/chat/engine/provider-wait.ts
// @subject packages/server/src/domain/chat/engine/provider-bridge.ts
// What the room is told while a runner holds a turn's request: the native SDK executable writes each protocol frame, the
// real agent-sdk runner, bridge and engine carry it, and each case reads the live `providerWait` frames the room's
// stream carries. A status names why the reply is late and ends when it does, never as a room warning.
import type { ChatBusEvent, ProviderWaitPhase } from "@orb/contracts/chat";
import type { JsonValue } from "@orb/kit/json";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { sdkEngineRoom } from "./engine-physical.ts";

interface PhysicalFrame {
  /** One of the frame names the physical SDK executable registers (`tests/support/node/contract/sdk-process.ts`). */
  readonly slot: string;
  readonly frame: Record<string, JsonValue>;
}

const server = { ids: createSeededIds() } as const;

const COMPACTING: PhysicalFrame = { slot: "bad-meta-status", frame: { type: "system", subtype: "status", status: "compacting" } };
const COMPACTED: PhysicalFrame = {
  slot: "bad-meta-compact",
  frame: {
    type: "system",
    subtype: "compact_boundary",
    ["compact_metadata"]: { trigger: "auto", ["pre_tokens"]: 30, ["post_tokens"]: 20, ["duration_ms"]: 5 },
  },
};
const RETRYING: PhysicalFrame = {
  slot: "bad-meta-retry",
  frame: { type: "system", subtype: "api_retry", error: "overloaded", attempt: 1, ["max_retries"]: 3, ["retry_delay_ms"]: 250, ["error_status"]: 529 },
};
const RATE_LIMIT_RESETS_AT_S = 1_900_000_000;
const rateLimit = (status: "rejected" | "allowed_warning"): PhysicalFrame => ({
  slot: "bad-meta-limit",
  frame: { type: "rate_limit_event", ["rate_limit_info"]: { status, utilization: 0.9, isUsingOverage: false, resetsAt: RATE_LIMIT_RESETS_AT_S } },
});

/** The `providerWait` phases the room's live stream carried while one turn ran, in order. */
async function phasesOfTurn(frames: PhysicalFrame[]): Promise<ProviderWaitPhase[]> {
  await using fixture = await sdkEngineRoom({ server, policy: { frames } });
  const seen: Extract<ChatBusEvent, { type: "providerWait" }>[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    fixture.h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.chatId === fixture.h.chatId && event.type === "providerWait") {
        seen.push(event);
      }
    }),
  );
  expect((await fixture.turn()).aborted).toBe(false);
  return seen.map((event) => event.phase);
}

test("a turn the runner compacts says so, and says it is done when the compaction ends", async () => {
  expect(await phasesOfTurn([COMPACTING, COMPACTED])).toEqual(["compacting", "started"]);
});

test("a turn whose request the runner retries says so until the reply starts", async () => {
  expect(await phasesOfTurn([RETRYING])).toEqual(["retrying", "started"]);
});

test("a turn the provider's rate limit holds says so until the reply starts", async () => {
  expect(await phasesOfTurn([rateLimit("rejected")])).toEqual(["rateLimited", "started"]);
});

// The controls: the runner's other events reach the same bridge and the same watcher, so a quiet room here means a
// warning-level rate limit and a plain turn are not statuses.
test("a rate-limit warning and a turn with no runner events leave the room's status alone", async () => {
  expect(await phasesOfTurn([rateLimit("allowed_warning")])).toEqual([]);
  expect(await phasesOfTurn([])).toEqual([]);
});
