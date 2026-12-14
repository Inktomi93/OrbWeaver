import type { GenerationCapability, Modality } from "@orb/contracts/inference";

function accepts(capability: GenerationCapability, modality: Modality): boolean {
  return capability.input.includes(modality);
}

export function acceptsImageInput(capability: GenerationCapability): boolean {
  return accepts(capability, "image");
}

/** CAN this wire answer with prose AND tool calls in ONE completion? (`tools.silencesProse`, inverted;
 *  `false` when the model carries no `tools` axis at all.) */
export function coEmitsProseWithTools(capability: GenerationCapability): boolean {
  return capability.tools !== undefined && capability.tools.silencesProse !== true;
}
