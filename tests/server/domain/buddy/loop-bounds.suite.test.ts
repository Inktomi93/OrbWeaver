// The numbers one loop step sends under (D366): a tool result at or under its cap is kept whole, one past it is kept
// as its head plus a note naming what was cut, and a verbatim read is stored whole or refused by name — never as a
// head, because the model may `edit` any text it was shown. The context size is the user's ask clamped to the model's
// window, and the refusal to grow past that window is named.
//
// Red: `clipToolResult` clipping at `< TOOL_RESULT_CHARS_MAX` instead of `<=` (a result of exactly the cap is stored
// as a head), and `contextSizeOf` returning the ask without the clamp (a size past the window).
// @subject packages/server/src/domain/buddy/contract/loop.ts
// @subject packages/server/src/domain/buddy/substrate/context.ts

import { windowForPreset } from "@orb/contracts/inference";
import { estimateTokens } from "@orb/kit/tokens";
import { expect, test } from "@orb/testkit/node";
import { generationRequests, toolResultInputs } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import { clipToolResult, SMALL_WINDOW_TOKENS, storedToolResult, TOOL_RESULT_CHARS_MAX } from "#server/domain/buddy/contract/loop.ts";
import { contextSizeOf } from "#server/domain/buddy/substrate/context.ts";

test("a result at or under the cap is kept whole, and one past it keeps its head and names the cut", () => {
  fc.assert(
    fc.property(toolResultInputs, ({ result }) => {
      const clipped = clipToolResult(result);
      let expected: ReturnType<typeof clipToolResult>;
      // Exactly the cap is still under it: the boundary is inclusive.
      if (result.length <= TOOL_RESULT_CHARS_MAX) {
        expected = { text: result };
      } else {
        const dropped = result.length - TOOL_RESULT_CHARS_MAX;
        expected = {
          text: `${result.slice(0, TOOL_RESULT_CHARS_MAX)}\n…[clipped: ${String(dropped)} of ${String(result.length)} characters dropped]`,
          clipped: result.length,
        };
      }
      expect(clipped).toStrictEqual(expected);
    }),
  );
});

test("a verbatim read is stored whole under the room, else refused by name — never as a head", () => {
  fc.assert(
    fc.property(toolResultInputs, ({ result, verbatim, room }) => {
      const stored = storedToolResult(result, { verbatim, room });
      const tokens = estimateTokens(result);
      let expected: ReturnType<typeof storedToolResult>;
      if (!verbatim) {
        expected = { ...clipToolResult(result), shown: true };
      } else if (tokens <= room) {
        expected = { text: result, shown: true };
      } else {
        expected = {
          text: `refused: this read returned ${String(result.length)} characters, about ${String(tokens)} tokens, past this step's ${String(room)}-token prompt room, so you were shown none of it. Read the file in ranges instead, such as: sed -n '1,200p' <path>`,
          shown: false,
        };
      }
      expect(stored).toStrictEqual(expected);
    }),
  );
});

test("the context size never passes the model's window, and the clamp is named exactly when it happened", () => {
  fc.assert(
    fc.property(generationRequests, ({ generation, requested }) => {
      const view = contextSizeOf(generation, requested);
      // The window is the preset rule's own clamp, so a changed model and a changed ask share one rule.
      expect(view.window).toBe(windowForPreset(generation, requested ?? undefined).context.window);
      expect(view.size).toBeLessThanOrEqual(view.window);
      expect(view.size).toBe(requested === null ? view.window : Math.min(requested, view.window));
      expect(view.smallWindow).toBe(view.size < SMALL_WINDOW_TOKENS);
      expect(view.clampReason !== null).toBe(requested !== null && requested > view.window);
    }),
  );
});
