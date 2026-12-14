// @subject packages/contracts/src/inference/capability/reads.ts
// @subject packages/client/src/features/preset/lib/reads.ts
// Where a token limit comes from, and what that means for a request: a guess holds nothing, a stated or declared limit
// does, and a preset's own Max context tokens outranks a guessed window.
import {
  contextLimitSource,
  GENERATION_FLOOR,
  leafAt,
  maxInputTokensOf,
  maxOutputCoversThinking,
  outputCeilingOf,
  outputLimitSource,
  PROTOCOL_DEFAULT_FEATURES,
  SETTABLE_WINDOW_FLOOR,
  windowForPreset,
  winnerOf,
} from "@orb/contracts/inference";
import { makeGenerationCapability, makeGenerationRead } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { windowFloorRaises } from "#client/features/preset/lib/reads.ts";

const STATED_MAX = 32_768;
const STATED_WINDOW = 200_000;
const PRESET_WINDOW = 128_000;
const TRAINED_MAX = 262_144;

const WINDOW = { keys: ["context", "window"] };
const MAX_TOKENS = { keys: ["output", "maxTokens"] };

const statedLimits = makeGenerationCapability({
  output: { ...GENERATION_FLOOR.output, maxTokens: { min: 1, max: STATED_MAX } },
  context: { window: STATED_WINDOW },
});
const stated = makeGenerationRead(statedLimits);
// Both limits on the kind floor's guess, as the fold leaves a model no tier describes.
const guessed = makeGenerationRead(makeGenerationCapability(), { estimated: [WINDOW, MAX_TOKENS] });
const declared = makeGenerationRead(statedLimits, { source: "declared" });

test("a limit is reported unless a guess or the user's own declaration stands behind it", () => {
  expect([outputLimitSource(stated.leaves), contextLimitSource(stated)]).toEqual(["reported", "reported"]);
  expect([outputLimitSource(declared.leaves), contextLimitSource(declared)]).toEqual(["override", "override"]);
  expect([outputLimitSource(guessed.leaves), contextLimitSource(guessed)]).toEqual(["guessed", "guessed"]);
});

test("a route that sends the window reports its ceiling whatever the window was folded from", () => {
  const sent = makeGenerationRead(makeGenerationCapability({ context: { ...guessed.generation.context, sendsWindow: true, trained: TRAINED_MAX } }), {
    estimated: [WINDOW],
  });
  expect(contextLimitSource(sent)).toBe("reported");
});

test("a stated or declared max output holds a request to it, and a guess with a guessed window holds nothing", () => {
  expect(outputCeilingOf(guessed)).toBeUndefined();
  expect(outputCeilingOf(stated)).toBe(STATED_MAX);
  expect(outputCeilingOf(declared)).toBe(STATED_MAX);
});

test("a guessed max output beside a stated window holds a reply to half the window, whoever stated it", () => {
  const statedWindow = makeGenerationCapability({ context: { window: STATED_WINDOW } });
  expect(outputCeilingOf(makeGenerationRead(statedWindow, { estimated: [MAX_TOKENS] }))).toBe(STATED_WINDOW / 2);
  expect(outputCeilingOf(makeGenerationRead(statedWindow, { source: "declared", estimated: [MAX_TOKENS] }))).toBe(STATED_WINDOW / 2);
  // The preset's own Max context tokens is the window the turn runs once it replaces a guessed one.
  expect(outputCeilingOf(windowForPreset(guessed, PRESET_WINDOW))).toBe(PRESET_WINDOW / 2);
});

test("a preset's Max context tokens becomes a guessed window as a winning preset-window attempt, and a stated window stays", () => {
  const windowed = windowForPreset(guessed, PRESET_WINDOW);
  expect(windowed.generation.context).toEqual({ window: PRESET_WINDOW });
  expect(contextLimitSource(windowed)).toBe("reported");
  expect(winnerOf(leafAt(windowed.leaves, ["context", "window"]))).toMatchObject({ source: "preset-window", outcome: "stated", value: PRESET_WINDOW });
  // Only the window's fact moves, and the preset's attempt comes after every step the record took.
  expect(winnerOf(leafAt(windowed.leaves, ["output", "maxTokens"]))).toMatchObject({ source: "kind-floor", outcome: "estimated" });
  const priorSteps = guessed.leaves.flatMap((leaf) => leaf.attempts.map((attempt) => attempt.step));
  expect(winnerOf(leafAt(windowed.leaves, ["context", "window"]))?.step).toBeGreaterThan(Math.max(...priorSteps));
  // The reply cap a guessed window held to nothing is held to what the preset's window leaves.
  expect(outputCeilingOf(guessed)).toBeUndefined();
  expect(outputCeilingOf(windowed)).toBe(PRESET_WINDOW / 2);
  expect(windowForPreset(guessed, undefined)).toBe(guessed);
  expect(windowForPreset(stated, PRESET_WINDOW)).toBe(stated);
  expect(windowForPreset(declared, PRESET_WINDOW)).toBe(declared);
});

test("a settable window still runs the preset's number within the trained maximum", () => {
  const settable = makeGenerationRead(makeGenerationCapability({ context: { window: 4096, sendsWindow: true, trained: TRAINED_MAX } }));
  expect(windowForPreset(settable, PRESET_WINDOW).generation.context.window).toBe(PRESET_WINDOW);
  expect(windowForPreset(settable, TRAINED_MAX * 2).generation.context.window).toBe(TRAINED_MAX);
});

test("a stated input cap rides the turn's window, and the read bounds it by the window the turn runs", () => {
  const capped = makeGenerationRead(
    makeGenerationCapability({
      context: { window: STATED_WINDOW, maxInputTokens: STATED_WINDOW - STATED_MAX, sendsWindow: true, trained: TRAINED_MAX },
    }),
  );
  const turn = windowForPreset(capped, PRESET_WINDOW).generation;
  expect(turn.context).toMatchObject({ window: PRESET_WINDOW, sendsWindow: true, trained: TRAINED_MAX, maxInputTokens: STATED_WINDOW - STATED_MAX });
  // The cap is the model's, but the turn's window is the preset's: prompt room never exceeds what this turn sends.
  expect(maxInputTokensOf(turn)).toBe(PRESET_WINDOW);
  // No tier stated one on this fixture, so the read invents nothing.
  expect(maxInputTokensOf(stated.generation)).toBeUndefined();
});

test("the floor raises the window only on a route that sends one, and only below the floor", () => {
  const settable = makeGenerationRead(makeGenerationCapability({ context: { window: TRAINED_MAX, sendsWindow: true, trained: TRAINED_MAX } }));
  expect(windowFloorRaises(settable, SETTABLE_WINDOW_FLOOR - 1)).toBe(true);
  expect(windowFloorRaises(settable, SETTABLE_WINDOW_FLOOR)).toBe(false);
  expect(windowFloorRaises(settable, undefined)).toBe(false);
  // No trained maximum stated: the guessed window yields to the preset's number, which the native send then floors.
  const sendsOnly = makeGenerationRead(makeGenerationCapability({ context: { ...guessed.generation.context, sendsWindow: true } }), {
    estimated: [WINDOW],
  });
  expect(windowFloorRaises(sendsOnly, SETTABLE_WINDOW_FLOOR - 1)).toBe(true);
  expect(windowFloorRaises(sendsOnly, SETTABLE_WINDOW_FLOOR)).toBe(false);
  // A route that sends no window never runs the floor, whatever the preset asks.
  expect(windowFloorRaises(guessed, SETTABLE_WINDOW_FLOOR - 1)).toBe(false);
});

test("max output covers the thinking on a model that thinks, except a budget-mode model on a route whose SDK adds the budget", () => {
  const effortModel = makeGenerationCapability({ reasoning: { mode: "effort", enabled: true } });
  const adaptiveModel = makeGenerationCapability({ reasoning: { mode: "adaptive", enabled: true } });
  const budgetModel = makeGenerationCapability({ reasoning: { mode: "budget", enabled: true } });
  // The route's own folded feature decides, so two servers on one wire can answer differently.
  const separate = { thinkingBudgetAddsToCap: PROTOCOL_DEFAULT_FEATURES["anthropic-messages"].thinkingBudgetAddsToCap };
  const shared = { thinkingBudgetAddsToCap: PROTOCOL_DEFAULT_FEATURES["chat-completions"].thinkingBudgetAddsToCap };
  expect([separate.thinkingBudgetAddsToCap, shared.thinkingBudgetAddsToCap]).toEqual([true, false]);
  expect(maxOutputCoversThinking(effortModel, shared)).toBe(true);
  expect(maxOutputCoversThinking(effortModel, separate)).toBe(true);
  expect(maxOutputCoversThinking(adaptiveModel, separate)).toBe(true);
  expect(maxOutputCoversThinking(budgetModel, shared)).toBe(true);
  expect(maxOutputCoversThinking(budgetModel, separate)).toBe(false);
  expect(maxOutputCoversThinking(stated.generation, shared)).toBe(false);
});
