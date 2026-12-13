// Imagery owns its capability and warning projection; execution retains the runtime's funding semantics.

import type { ImageryWarning } from "@orb/contracts/imagery";
import { IMAGERY_PLAIN_WARNING_CODES } from "@orb/contracts/imagery";
import type { ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import { generationOf } from "@orb/inference";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { ImageProviderDeps, ImageProviderOps } from "../contract/generation-ops.ts";

type ImageFeatureDropWarning = Extract<ResolvedWarning, { readonly code: typeof WARNING_CODE.imageFeatureDropped }>;

function isPlainWarningCode(code: string): code is (typeof IMAGERY_PLAIN_WARNING_CODES)[number] {
  return IMAGERY_PLAIN_WARNING_CODES.some((plain) => plain === code);
}

/** The warning's field and the value the request asked for it, as the runtime typed them. */
function imageFeatureDropOf(warning: ImageFeatureDropWarning): ImageryWarning {
  const { code, message: detail } = warning;
  switch (warning.field) {
    case "aspectRatio":
      return { code, detail, field: warning.field, value: warning.value };
    case "seed":
      return { code, detail, field: warning.field, value: warning.value };
    default:
      return assertNeverDropField(warning);
  }
}

function assertNeverDropField(warning: never): never {
  throw new DomainInternalFaultError(`imageFeatureDropOf: unhandled image drop ${JSON.stringify(warning)}`);
}

/** The runtime warnings imagery names to its caller: the plain drops by their prose, and the image feature drop with
 *  the field and value it carries. A code outside both is the chat turn's own and stays there. */
function imageryWarningsOf(warning: ResolvedWarning): readonly ImageryWarning[] {
  if (warning.code === WARNING_CODE.imageFeatureDropped) {
    return [imageFeatureDropOf(warning)];
  }
  return isPlainWarningCode(warning.code) ? [{ code: warning.code, detail: warning.message }] : [];
}

export function createImageProviderOps(deps: ImageProviderDeps): ImageProviderOps {
  return {
    resolveGenerateImage: async (funder, signal, actor): ReturnType<ImageProviderOps["resolveGenerateImage"]> => {
      const principal = await deps.principalOf(funder);
      const { resolved } = await deps.resolve({ task: "generateImage", principal, signal, reach: "full", ...(actor !== undefined ? { actor } : {}) });
      return { connection: resolved, capability: generationOf(resolved) };
    },
    generateImage: async (req): ReturnType<ImageProviderOps["generateImage"]> => {
      const result = await deps.generateImage(req);
      return {
        images: result.images,
        model: result.model,
        usage: result.usage,
        warnings: result.warnings.flatMap((warning) => imageryWarningsOf(warning)),
      };
    },
  };
}
