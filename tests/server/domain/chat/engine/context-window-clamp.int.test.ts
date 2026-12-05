// @subject packages/server/src/domain/chat/engine/engine.ts
// A preset's Max context past the model's window runs at the window on the agent-sdk wire, and the room is told which
// figure was asked and which ran. The native SDK executable is scripted, the real agent-sdk runner clamps, and the
// engine's runner-warning fold carries both figures onto the durable `settings_adjusted` event.
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { sdkEngineRoom } from "./engine-physical.ts";

const WINDOW = 32_000;
const OVER = WINDOW * 2;
const FITS = WINDOW / 2;
const AUTO = { mode: "auto", thresholdPct: 0.8 } as const;

test("a Max context past the window raises one notice naming both figures, and one inside the window raises none", async () => {
  await using fixture = await sdkEngineRoom({ window: WINDOW });

  expect((await fixture.turn({ maxContextTokens: FITS, compaction: AUTO })).aborted).toBe(false);
  expect(await fixture.warnings()).toEqual([]);

  expect((await fixture.turn({ maxContextTokens: OVER, compaction: AUTO })).aborted).toBe(false);
  expect(await fixture.warnings()).toMatchObject([
    {
      type: "warning",
      chatId: fixture.h.chatId,
      code: SETTINGS_ADJUSTED_CODE,
      adjustment: WARNING_CODE.contextWindowClamped,
      askedWindow: OVER,
      appliedWindow: WINDOW,
    },
  ]);
});
