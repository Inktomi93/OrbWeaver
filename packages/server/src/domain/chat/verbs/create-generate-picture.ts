import type { GeneratePicture } from "@orb/contracts/imagery";
import type { GeneratePictureOp } from "../contract/context.ts";

/** Chat's `generatePicture` op over imagery's orchestrator: forwards the request and maps imagery's
 * `GeneratedPicture` onto chat's chat-local structural result (chat cannot import imagery's types). */

export function createGeneratePictureOp(generatePicture: GeneratePicture<AbortSignal>): GeneratePictureOp {
  return async (p): ReturnType<GeneratePictureOp> => {
    const picture = await generatePicture({
      caller: p.caller,
      runAsUserId: p.runAsUserId,
      chatId: p.chatId,
      automationDepth: 0,
      ...(p.mode === "free" ? { mode: p.mode, prompt: p.prompt } : { mode: p.mode, ...(p.prompt !== undefined ? { prompt: p.prompt } : {}) }),

      ...(p.n !== undefined ? { n: p.n } : {}),
      ...(p.size !== undefined ? { size: p.size } : {}),
      ...(p.negative !== undefined ? { negative: p.negative } : {}),
      ...(p.gallery !== undefined ? { gallery: p.gallery } : {}),
      ...(p.timeZone !== undefined ? { timeZone: p.timeZone } : {}),
      signal: p.signal,
    });
    return {
      images: picture.images.map((img) => ({ assetId: img.assetId })),
      warnings: picture.warnings.map((w) => ({ code: w.code, detail: w.detail })),
    };
  };
}
