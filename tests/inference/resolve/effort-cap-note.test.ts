// A picked effort above `high` beside a reply cap that also holds the model's thinking carries a note on every vendor
// whose cap covers thinking, and the pick still rides. The rule reads the capability and the route, never a vendor: an
// effort row on chat-completions and an adaptive row on anthropic-messages warn alike. The room says the note once per preset and connection pair, because it rides the
// `settings_adjusted` cadence (`tests/client/features/chat/components/turn-drops-notice.ct.tsx`).
// @subject packages/inference/src/plan/reasoning.ts
import type { ChatApi, GenerationCapability } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { resolveChat } from "@orb/inference";
import { makeGenerationCapability, makeGenerationRead, makeOutputRoute } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const SMALL_CAP = 2048;
const ROOMY_CAP = 60_000;
// A model whose own cap leaves the roomy reply cap whole.
const OUTPUT: GenerationCapability["output"] = { maxTokens: { min: 1, max: 128_000 }, modalities: ["text"] };

function resolvedAt(reasoning: GenerationCapability["reasoning"], api: ChatApi, params: UserIntent): ReturnType<typeof resolveChat> {
  return resolveChat(params, makeGenerationRead(makeGenerationCapability({ reasoning, output: OUTPUT })), { route: makeOutputRoute(api) });
}

function noteCodes(reasoning: GenerationCapability["reasoning"], api: ChatApi, params: UserIntent): readonly string[] {
  return resolvedAt(reasoning, api, params).warnings.flatMap((warning) => (warning.code === WARNING_CODE.effortMayFillOutputCap ? [warning.code] : []));
}

const OPENAI_EFFORT: GenerationCapability["reasoning"] = { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high", "xhigh"] };
const CLAUDE_ADAPTIVE: GenerationCapability["reasoning"] = { mode: "adaptive", enabled: true, effortLevels: ["low", "medium", "high", "xhigh", "max"] };

test("an effort row on chat-completions at xhigh notes a small cap and stays quiet with room", () => {
  expect(noteCodes(OPENAI_EFFORT, "chat-completions", { effort: "xhigh", maxOutputTokens: SMALL_CAP })).toEqual([WARNING_CODE.effortMayFillOutputCap]);
  // The note changes nothing it names: the pick and the cap ride as the user set them.
  const noted = resolvedAt(OPENAI_EFFORT, "chat-completions", { effort: "xhigh", maxOutputTokens: SMALL_CAP });
  expect([noted.reasoning.effort, noted.maxOutputTokens]).toEqual(["xhigh", SMALL_CAP]);
  expect(noteCodes(OPENAI_EFFORT, "chat-completions", { effort: "xhigh", maxOutputTokens: ROOMY_CAP })).toEqual([]);
  expect(noteCodes(OPENAI_EFFORT, "chat-completions", { effort: "high", maxOutputTokens: SMALL_CAP })).toEqual([]);
});

test("an adaptive row on anthropic-messages at max notes a small cap and stays quiet with room", () => {
  expect(noteCodes(CLAUDE_ADAPTIVE, "anthropic-messages", { effort: "max", maxOutputTokens: SMALL_CAP })).toEqual([WARNING_CODE.effortMayFillOutputCap]);
  expect(noteCodes(CLAUDE_ADAPTIVE, "anthropic-messages", { effort: "max", maxOutputTokens: ROOMY_CAP })).toEqual([]);
});

test("a default effort the user did not pick carries no note, however small the cap", () => {
  expect(noteCodes({ ...OPENAI_EFFORT, defaultEffort: "xhigh" }, "chat-completions", { maxOutputTokens: SMALL_CAP })).toEqual([]);
  // The control: the same level picked by the user does carry it.
  expect(noteCodes({ ...OPENAI_EFFORT, defaultEffort: "xhigh" }, "chat-completions", { effort: "xhigh", maxOutputTokens: SMALL_CAP })).toEqual([
    WARNING_CODE.effortMayFillOutputCap,
  ]);
});
