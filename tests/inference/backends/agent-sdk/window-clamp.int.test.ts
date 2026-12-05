// @subject packages/inference/src/backends/agent-sdk/translate.ts
// Native compaction on the agent-sdk wire runs at the smaller of the preset's Max context and the resolved window. A
// preset past the window is clamped to it and the turn says so, naming the figure asked and the figure that ran, so the
// room can tell the user their setting was overridden. The request is read off the wire capture (the SDK query input
// the spawn env is built from), through the real root and the scripted runtime.
import { WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { chatCapability, driveChat } from "../../conformance/runtime.fixtures.ts";

const ROUTE = { wire: "agent-sdk", api: "agent-sdk" } as const;
const WINDOW = 150_000;
const SCRIPT = { deltas: ["ok"], stop: "stop", tokensIn: 5, tokensOut: 1 } as const;
const CAPABILITY = chatCapability({ context: { window: WINDOW } });
const AUTO = { mode: "auto", thresholdPct: 0.8 } as const;
const FITS = 60_000;
const OVER = WINDOW * 2;

async function turnWith(params: Parameters<typeof driveChat>[1]["params"]): Promise<{ sent: unknown; clamps: readonly unknown[] }> {
  const { captured, events } = await driveChat(ROUTE, { script: SCRIPT, capability: CAPABILITY, params });
  return {
    sent: captured[0]?.["maxContextTokens"],
    clamps: events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.contextWindowClamped),
  };
}

test("a Max context past the window runs at the window, and the warning names both figures", async () => {
  const { sent, clamps } = await turnWith({ maxContextTokens: OVER, compaction: AUTO });
  expect(sent).toBe(WINDOW);
  expect(clamps).toMatchObject([{ askedWindow: OVER, appliedWindow: WINDOW }]);
});

test("a Max context inside the window runs as stated and says nothing", async () => {
  const { sent, clamps } = await turnWith({ maxContextTokens: FITS, compaction: AUTO });
  expect(sent).toBe(FITS);
  expect(clamps).toEqual([]);
});

test("a Max context past the window says nothing when native compaction is off, because nothing carries the cap", async () => {
  const { sent, clamps } = await turnWith({ maxContextTokens: OVER });
  expect(sent, "the capture reads an absent cap as null").toBeNull();
  expect(clamps).toEqual([]);
});
