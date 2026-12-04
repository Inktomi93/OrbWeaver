// Imagery owns its capability and warning projection; execution retains the runtime's funding semantics.

import { IMAGERY_PLAIN_WARNING_CODES } from "@orb/contracts/imagery";
import type { ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { generationOf } from "@orb/inference";
import type { ImageProviderDeps, ImageProviderOps } from "../contract/generation-ops.ts";
import type { ImageryWarning } from "../contract/results.ts";
import type { ImageGenerateRequest } from "../contract/service.ts";

type ImageFeatureDropWarning = Extract<ResolvedWarning, { readonly code: typeof WARNING_CODE.imageFeatureDropped }>;

function isPlainWarningCode(code: string): code is (typeof IMAGERY_PLAIN_WARNING_CODES)[number] {
  return IMAGERY_PLAIN_WARNING_CODES.some((plain) => plain === code);
}

/** The warning's field and the value the request asked for it, typed. The runtime spells the value as text, so it is read
 *  back off the request that produced it; a field the request did not state was never dropped. */
function imageFeatureDropOf(warning: ImageFeatureDropWarning, req: Pick<ImageGenerateRequest, "aspectRatio" | "seed">): readonly ImageryWarning[] {
  const { code, message: detail } = warning;
  switch (warning.field) {
    case "aspectRatio":
      return req.aspectRatio === undefined ? [] : [{ code, detail, field: warning.field, value: req.aspectRatio }];
    case "seed":
      return req.seed === undefined ? [] : [{ code, detail, field: warning.field, value: req.seed }];
    default:
      return assertNeverDropField(warning.field);
  }
}

function assertNeverDropField(field: never): never {
  throw new Error(`imageFeatureDropOf: unhandled image drop field ${JSON.stringify(field)}`);
}

/** The runtime warnings imagery names to its caller: the plain drops by their prose, and the image feature drop with
 *  the field and value it carries. A code outside both is the chat turn's own and stays there. */
function imageryWarningsOf(warning: ResolvedWarning, req: Pick<ImageGenerateRequest, "aspectRatio" | "seed">): readonly ImageryWarning[] {
  if (warning.code === WARNING_CODE.imageFeatureDropped) {
    return imageFeatureDropOf(warning, req);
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
        warnings: result.warnings.flatMap((warning) => imageryWarningsOf(warning, req)),
      };
    },
  };
}
