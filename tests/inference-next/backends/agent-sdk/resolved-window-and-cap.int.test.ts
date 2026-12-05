// @subject packages/inference-next/src/backends/agent-sdk/runner.ts
// @subject packages/inference-next/src/backends/agent-sdk/translate.ts
// The agent-sdk turn states the resolved capability's window and output cap, on the request the runtime is spawned with
// and on the record the turn leaves. The scripted runtime reports a different window and cap than the capability, so a
// turn recorded from the runtime's own numbers, or sent without the capability's ceiling, fails on the figure it names.
// The request is read off the wire capture (the SDK query input the spawn env is built from), the record off the turn.
import type { Capability } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatEvent } from "@orb/inference-next";
import { toChatRequest } from "@orb/inference-next";
import { expect, test } from "@orb/testkit/node";
import type { RouteTurn } from "../../conformance/runtime.fixtures.ts";
import { chatCapability, driveRouteTurn, modelForWire } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";

const CAPABILITY_WINDOW = 150_000;
const CAPABILITY_CEILING = 4096;
const PRESET_CAP = 1000;
const PRESET_WINDOW = 60_000;
const RUNTIME_WINDOW = 123_456;
const RUNTIME_CAP = 7777;
const ROUTE = { wire: "agent-sdk", api: "agent-sdk" } as const;

/** A capability whose window and ceiling both differ from what the scripted runtime reports. */
const STATED: Capability = chatCapability({
  context: { window: CAPABILITY_WINDOW },
  output: { maxTokens: { min: 1, max: CAPABILITY_CEILING }, structured: ["schema"], modalities: ["text"] },
});

async function turnOn(params: UserIntent, capability: Capability | undefined): Promise<RouteTurn> {
  return await driveRouteTurn(
    ROUTE,
    { deltas: ["ok"], stop: "stop", tokensIn: 5, tokensOut: 1, runtime: { contextWindow: RUNTIME_WINDOW, maxOutputTokens: RUNTIME_CAP } },
    async (root, chatId) =>
      toChatRequest({
        connection: await wireConnection(root, {
          task: "chat",
          providerId: "claude-sub",
          model: modelForWire(ROUTE.wire),
          api: ROUTE.api,
          ...(capability === undefined ? {} : { capability }),
        }),
        params,
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
        chatId,
        signal: new AbortController().signal,
      }),
  );
}

function clampsOf(turn: RouteTurn): readonly ChatEvent[] {
  return turn.turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.contextWindowClamped);
}

function requestOf(turn: RouteTurn): Record<string, unknown> {
  const [body] = turn.captured;
  if (body === undefined) {
    throw new Error("the agent-sdk turn left no wire capture");
  }
  return body;
}

test("a preset that states no output cap sends the declared ceiling", async () => {
  const turn = await turnOn({}, STATED);
  expect(requestOf(turn)["maxTokens"], "the runtime was told the declared ceiling").toBe(CAPABILITY_CEILING);
});

test("the record states the capability's window and the cap the turn ran under, not the runtime's report", async () => {
  const { turn } = await turnOn({}, STATED);
  expect(turn.usage.maxOutputTokens).toBe(CAPABILITY_CEILING);
  expect(turn.usage.contextWindow).toBe(CAPABILITY_WINDOW);
});

test("a preset that states an output cap sends it, and the record states the same number", async () => {
  const turn = await turnOn({ maxOutputTokens: PRESET_CAP }, STATED);
  expect(requestOf(turn)["maxTokens"]).toBe(PRESET_CAP);
  expect(turn.turn.usage.maxOutputTokens).toBe(PRESET_CAP);
});

const AUTO = { mode: "auto", thresholdPct: 0.8 } as const;
const OVER_WINDOW = CAPABILITY_WINDOW * 2;

test("native compaction runs at the preset's Max context when it fits the window, and says nothing", async () => {
  const turn = await turnOn({ maxContextTokens: PRESET_WINDOW, compaction: AUTO }, STATED);
  expect(requestOf(turn)["maxContextTokens"], "the user's smaller setting wins").toBe(PRESET_WINDOW);
  expect(clampsOf(turn)).toEqual([]);
});

test("native compaction clamps a Max context past the window to the window and warns with the figure that ran", async () => {
  const turn = await turnOn({ maxContextTokens: OVER_WINDOW, compaction: AUTO }, STATED);
  expect(requestOf(turn)["maxContextTokens"]).toBe(CAPABILITY_WINDOW);
  expect(clampsOf(turn)).toMatchObject([{ askedWindow: OVER_WINDOW, appliedWindow: CAPABILITY_WINDOW }]);
});

test("native compaction with no Max context runs at the resolved window", async () => {
  const turn = await turnOn({ compaction: AUTO }, STATED);
  expect(requestOf(turn)["maxContextTokens"]).toBe(CAPABILITY_WINDOW);
  expect(clampsOf(turn)).toEqual([]);
});

test("a capability that states no window or ceiling leaves the runtime's own report as the record's source", async () => {
  const turn = await turnOn({}, undefined);
  // The control for the cases above: the scripted runtime's figures do reach the record when nothing else states one.
  expect(turn.turn.usage.contextWindow).toBe(RUNTIME_WINDOW);
  expect(turn.turn.usage.maxOutputTokens).toBe(RUNTIME_CAP);
});
