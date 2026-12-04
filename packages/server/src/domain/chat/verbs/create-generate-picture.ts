import type { GeneratePicture } from "@orb/contracts/imagery";
import type { GeneratePictureOp } from "../contract/context.ts";

/** Chat's `generatePicture` op over imagery's orchestrator: forwards the request as a room picture, so imagery
 * resolves its run-as principal through chat's one seat check (`resolveRoomRunAs`), and maps imagery's
 * `GeneratedPicture` onto chat's chat-local structural result (chat cannot import imagery's types). */

export function createGeneratePictureOp(generatePicture: GeneratePicture<AbortSignal>): GeneratePictureOp {
  return async (p): ReturnType<GeneratePictureOp> => {
    const { caller, chatId, subjectCharacterId, useAvatarReference, n, size, aspectRatio, seed, negative, gallery, timeZone, signal } = p;
    const picture = await generatePicture({
      caller,
      room: true,
      chatId,
      automationDepth: 0,
      ...(p.mode === "free" ? { mode: p.mode, prompt: p.prompt } : { mode: p.mode, prompt: p.prompt }),
      subjectCharacterId,
      useAvatarReference,
      n,
      size,
      aspectRatio,
      seed,
      negative,
      gallery,
      timeZone,
      signal,
    });
    return {
      images: picture.images.map((img) => ({ assetId: img.assetId })),
      warnings: picture.warnings.map((w) => ({ code: w.code })),
    };
  };
}
