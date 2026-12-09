// A side generation's sampling: the preset's knob beats the posture's, the posture fills only what the preset leaves
// unset, and effort and the thinking budget are one reasoning choice, so a preset that states either keeps the posture's
// effort out.
// @subject packages/inference/src/resolve/side-gen.ts
import { resolveSideGenSampling } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";

const TAGS = { prefix: "<think>", suffix: "</think>" };

test("a knob the preset sets wins, the posture fills the rest, and a knob in neither stays absent", () => {
  const folded = resolveSideGenSampling({ temperature: 0.2, maxOutputTokens: 800 }, { temperature: 0.9, topP: 0.5 });
  expect(folded).toStrictEqual({ temperature: 0.9, maxOutputTokens: 800, topP: 0.5 });
  expect(resolveSideGenSampling({ temperature: 0.2 })).toStrictEqual({ temperature: 0.2 });
});

test("a preset that states a thinking budget keeps the posture's effort out, and one that states neither keeps it in", () => {
  const posture = { effort: "none", maxOutputTokens: 800 } as const;
  expect(resolveSideGenSampling(posture, { thinkingBudgetTokens: 4000 })).toStrictEqual({ maxOutputTokens: 800, thinkingBudgetTokens: 4000 });
  expect(resolveSideGenSampling(posture, { effort: "high" })).toStrictEqual({ maxOutputTokens: 800, effort: "high" });
  expect(resolveSideGenSampling(posture, { temperature: 0.4 })).toStrictEqual({ effort: "none", maxOutputTokens: 800, temperature: 0.4 });
  expect(resolveSideGenSampling(posture)).toStrictEqual({ effort: "none", maxOutputTokens: 800 });
});

test("a preset's reasoning tag pair rides through, and a field the role does not take is dropped from both sides", () => {
  expect(resolveSideGenSampling({ temperature: 0.2 }, { reasoningTags: TAGS })).toStrictEqual({ temperature: 0.2, reasoningTags: TAGS });
  // A chat turn's own intent is not a role's: a whole intent handed in loses its chat-only fields.
  const folded = resolveSideGenSampling({ temperature: 0.2, banEos: true }, { topP: 0.5, carryReasoning: "conversation" });
  expect(folded).toStrictEqual({ temperature: 0.2, topP: 0.5 });
});
