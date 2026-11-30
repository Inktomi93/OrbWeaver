// domain/imagery/substrate/size — the semantic size presets (doc 02 §6). These are gpt-image-1's published
// size set: the most constrained mainstream hosted editor gets exact passthrough; every other hosted model
// snaps arbitrary dimensions to its own buckets anyway, so optimizing for the strictest wire wins.
//
// FORK 2 (doc 05): the substrate lands with I1; the REQUEST-passing (the runner reads `size`)
// rides I2 in the same commit as the domain-mirror widening — so SIZE_PRESETS/defaultSizeFor have no I1
// consumer yet (the born-compliant substrate posture, mirroring the INERT I0 contract widening).

import type { PromptTemplateMode, SizePresetName } from "@orb/contracts/imagery";
import { sizePresetsOffered, sizePresetTier } from "@orb/contracts/imagery";
import type { GenerationCapability } from "@orb/contracts/inference";
import { ImageSizeUnsupportedError } from "../contract/errors.ts";

export const SIZE_PRESETS = {
  square: { width: 1024, height: 1024 },
  portrait: { width: 1024, height: 1536 },
  landscape: { width: 1536, height: 1024 },
  square2k: { width: 2048, height: 2048 },
  portrait2k: { width: 2048, height: 3072 },
  landscape2k: { width: 3072, height: 2048 },
  square4k: { width: 4096, height: 4096 },
  portrait4k: { width: 4096, height: 6144 },
  landscape4k: { width: 6144, height: 4096 },
} as const satisfies Record<SizePresetName, { readonly width: number; readonly height: number }>;

/** Refuse a preset the resolved model does not offer, before any provider call: a larger tier is sent only to a model
 *  whose `imageSizes` lists it, never snapped to a smaller one in silence. */
export function assertSizeOffered(preset: SizePresetName | undefined, resolution: { readonly model: string; readonly capability: GenerationCapability }): void {
  if (preset === undefined || sizePresetsOffered(resolution.capability.imageSizes).includes(preset)) {
    return;
  }
  throw new ImageSizeUnsupportedError(`imagery: model "${resolution.model}" does not offer the ${sizePresetTier(preset) ?? preset} size "${preset}"`);
}

/** face/character → portrait; background/scenario → landscape; free → square. The mapped-Record dispatch
 *  (§5.5): a new tuple member fails `tsc` here until it declares its default. */
const DEFAULT_SIZE_BY_MODE: Record<PromptTemplateMode, SizePresetName> = {
  free: "square",
  character: "portrait",
  face: "portrait",
  scenario: "landscape",
  background: "landscape",
  character_multimodal: "portrait",
  face_multimodal: "portrait",
};

export function defaultSizeFor(mode: PromptTemplateMode): SizePresetName {
  return DEFAULT_SIZE_BY_MODE[mode];
}
