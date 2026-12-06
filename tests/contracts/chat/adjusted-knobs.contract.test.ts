// @subject packages/contracts/src/chat/adjusted-knobs.ts
// A dropped-setting warning crosses the wire only when it names a knob the turn can report: every sampler and each model
// control whose registry entry reports its drop. A control that never reports (an app setting, or a model control the
// registry marks silent) is refused, so a turn cannot claim to have dropped it.
import { resolvedWarningSchema, WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const dropped = (knob: string): unknown => ({ code: WARNING_CODE.samplingKnobDropped, message: "operator context", knob });

test("a drop names a sampler or a reporting model control, never a silent control or an app setting", () => {
  for (const knob of ["temperature", "banEos", "quality", "thinkingBudgetTokens", "carryReasoning", "replyMedia", "parallelToolCalls", "samplerOrder"]) {
    expect(resolvedWarningSchema.safeParse(dropped(knob)).success, knob).toBe(true);
  }
  for (const knob of ["effort", "verbosity", "thinkingDisplay", "reasoningSeed", "maxOutputTokens", "compaction", "roleHandling"]) {
    expect(resolvedWarningSchema.safeParse(dropped(knob)).success, knob).toBe(false);
  }
});
