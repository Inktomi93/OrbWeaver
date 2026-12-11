// Gemini 2.5 thinks on a token budget, and each model states its own range on the native wire: a stated budget inside the
// range is sent as given, one outside it is moved to the nearest edge and says so.
// @subject packages/inference/src/capability/sources/curated/google.ts
// @subject packages/inference/src/plan/reasoning.ts
import { expect, test } from "@orb/testkit/node";
import { geminiTurn, THINKING_CONFIG } from "./thinking-turn.fixtures.ts";

const RANGES = [
  { model: "gemini-2.5-flash", min: 1, max: 24_576 },
  { model: "gemini-2.5-flash-lite", min: 512, max: 24_576 },
  { model: "gemini-2.5-pro", min: 128, max: 32_768 },
] as const;
const LARGE_OUTPUT = 100_000;

test.for(RANGES)("$model sends a budget on its own range: $min to $max", async ({ model, min, max }) => {
  const inside = await geminiTurn(model, { thinkingBudgetTokens: max - 1, maxOutputTokens: LARGE_OUTPUT });
  expect(inside.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: true, thinkingBudget: max - 1 });
  expect(inside.warnings).toEqual([]);

  const over = await geminiTurn(model, { thinkingBudgetTokens: max + 1000, maxOutputTokens: LARGE_OUTPUT });
  expect(over.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: true, thinkingBudget: max });

  const under = await geminiTurn(model, { thinkingBudgetTokens: min, maxOutputTokens: LARGE_OUTPUT });
  expect(under.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: true, thinkingBudget: min });
});

test("a budget below Flash-Lite's 512 floor is raised to it, where Pro's own floor lets the same ask stand", async () => {
  const lite = await geminiTurn("gemini-2.5-flash-lite", { thinkingBudgetTokens: 200, maxOutputTokens: LARGE_OUTPUT });
  expect(lite.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: true, thinkingBudget: 512 });
  const pro = await geminiTurn("gemini-2.5-pro", { thinkingBudgetTokens: 200, maxOutputTokens: LARGE_OUTPUT });
  expect(pro.body).toHaveProperty(THINKING_CONFIG, { includeThoughts: true, thinkingBudget: 200 });
});
