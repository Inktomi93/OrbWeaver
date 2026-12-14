import { resolveProseText } from "@orb/contracts/prose";
import type { ImageryInstructionDeps, ImageryInstructionOps } from "../contract/generation-ops.ts";
import { IMAGERY_NEGATIVE_SLOT_ID, resolveImageryCaption, resolveImageryTemplate } from "../substrate/index.ts";

export function createImageryInstructions(deps: ImageryInstructionDeps): ImageryInstructionOps {
  return {
    resolvePromptTemplate: async (runAs, mode) => resolveImageryTemplate((await deps.loadUserSettings(runAs.userId)).prose, mode),
    resolveCaptionInstruction: async (runAs, mode) => resolveImageryCaption((await deps.loadUserSettings(runAs.userId)).prose, mode),
    resolveNegativeBase: async (runAs) => resolveProseText(IMAGERY_NEGATIVE_SLOT_ID, (await deps.loadUserSettings(runAs.userId)).prose),
  };
}
