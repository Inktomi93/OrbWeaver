// Imagery owns its capability and warning projection; execution retains the runtime's funding semantics.

import { IMAGERY_PLAIN_WARNING_CODES } from "@orb/contracts/imagery";
import type { ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { generationOf } from "@orb/inference";
import type { ImageProviderDeps, ImageProviderOps } from "../contract/generation-ops.ts";
import type { ImageryWarning } from "../contract/results.ts";

function isPlainWarningCode(code: string): code is (typeof IMAGERY_PLAIN_WARNING_CODES)[number] {
  return IMAGERY_PLAIN_WARNING_CODES.some((plain) => plain === code);
}

/** The runtime warnings imagery names to its caller: the plain drops by their prose, and the image feature drop with
 *  the field and value it carries. A code outside both is the chat turn's own and stays there. */
function imageryWarningsOf(warning: ResolvedWarning): readonly ImageryWarning[] {
  if (warning.code === WARNING_CODE.imageFeatureDropped) {
    return [{ code: warning.code, detail: warning.message, field: warning.field, value: warning.value }];
  }
  return isPlainWarningCode(warning.code) ? [{ code: warning.code, detail: warning.message }] : [];
}

export function createImageProviderOps(deps: ImageProviderDeps): ImageProviderOps {
  return {
    resolveGenerateImage: async (runAs, signal, actor): ReturnType<ImageProviderOps["resolveGenerateImage"]> => {
      const { resolved } = await deps.resolve({ task: "generateImage", principal: runAs, signal, ...(actor !== undefined ? { actor } : {}) });
      return { connection: resolved as Resolved<"generateImage">, capability: generationOf(resolved) };
    },
    generateImage: async (req): ReturnType<ImageProviderOps["generateImage"]> => {
      const result = await deps.generateImage(req);
      return {
        images: result.images,
        model: result.model,
        usage: result.usage,
        warnings: result.warnings.flatMap(imageryWarningsOf),
      };
    },
  };
}
