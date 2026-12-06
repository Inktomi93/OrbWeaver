// The lists the preset control registry derives keep their meaning: a dropped-setting warning names only a sampler or a
// control that reports its drop, the capability knobs include the Reasoning switch and no app setting, and a role preset
// carries no chat-only field.
import type { AdjustedKnob } from "@orb/contracts/chat";
import type { CapabilityKnob, RolePresetParams, UserIntent } from "@orb/contracts/preset";
import { expectTypeOf } from "vitest";

// Every registry field a warning or a capability gate names is a real intent field, the `advanced` group flattened.
type IntentField = keyof UserIntent | keyof NonNullable<UserIntent["advanced"]>;
expectTypeOf<Exclude<AdjustedKnob | Exclude<CapabilityKnob, "reasoning">, IntentField>>().toEqualTypeOf<never>();

expectTypeOf<"parallelToolCalls" | "carryReasoning" | "banEos" | "samplerOrder">().toExtend<AdjustedKnob>();
expectTypeOf<Extract<AdjustedKnob, "effort" | "verbosity" | "thinkingDisplay" | "maxOutputTokens">>().toEqualTypeOf<never>();

expectTypeOf<"reasoning" | "effort" | "temperature" | "parallelToolCalls">().toExtend<CapabilityKnob>();
expectTypeOf<Extract<CapabilityKnob, "maxOutputTokens" | "compaction" | "roleHandling" | "responseCache">>().toEqualTypeOf<never>();

expectTypeOf<Extract<keyof RolePresetParams, "banEos" | "carryReasoning" | "quality" | "advanced" | "compaction">>().toEqualTypeOf<never>();
expectTypeOf<"temperature" | "maxContextTokens" | "effort" | "responseCache">().toExtend<keyof RolePresetParams>();
