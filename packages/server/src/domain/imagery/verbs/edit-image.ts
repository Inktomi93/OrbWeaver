// verb: editImage — explicit edit of an existing owned image (doc 02 §4). Order: resolve source bytes
// (owned asset via the owner-gated `readAsset`, or direct upload bytes) → resolve role + capability →
// CAPABILITY GATE: a model without `image.edit` THROWS `ImageEditUnsupportedError` (the asymmetric
// posture — an explicit edit silently degraded to an unrelated text→image would violate least surprise,
// doc 01 §3.4; contrast B3's drop-with-warning) → build the `edit:{image,mask?,references?}` request (`prompt` is the
// instruction VERBATIM — no template, no extraction) → the shared generation tail (`edited:true`,
// `mode:"free"`, never reuse-gated — edits are moment art, doc 03 §4.4). Never posts (the caller's job).

import type { Principal, RequestPrincipal } from "@orb/contracts/identity";
import { ownFunderOf } from "@orb/contracts/identity";
import type { GeneratedPicture } from "@orb/contracts/imagery";
import { acceptsImageEdit } from "@orb/contracts/inference";
import type { AssetId } from "@orb/kit/ids";
import { ImageEditUnsupportedError, ImageryNotConfiguredError } from "../contract/errors.ts";
import type { EditImageParams, EditImageSource } from "../contract/params.ts";
import type { RunGeneration } from "../contract/results.ts";
import type { ImageryContext, ImageryService, ResolvedGenerateImage } from "../contract/service.ts";
import { assertSizeOffered, SIZE_PRESETS, statedRatioAndSeed } from "../substrate/size.ts";

/** Default fan-out when the caller omits `n` (the wire clamps to 1..4). */
const DEFAULT_IMAGE_COUNT = 1;

/** Resolve the edit's init-image bytes: an owned `assetId` reads through the owner-gated `readAsset` port
 *  (throws assets' not-found on non-owned — imagery does not re-gate); an upload's bytes are used directly. */
async function resolveSourceBytes(ctx: ImageryContext, caller: Principal, source: EditImageSource): Promise<Uint8Array> {
  if ("assetId" in source) {
    const assetId: AssetId = source.assetId;
    const { bytes } = await ctx.readAsset(caller, assetId);
    return bytes;
  }
  return source.bytes;
}

/** Resolve the generateImage role + capability; a resolve failure wraps into `ImageryNotConfiguredError`. */
async function resolveOrThrow(ctx: ImageryContext, caller: RequestPrincipal, signal: AbortSignal): Promise<ResolvedGenerateImage> {
  try {
    return await ctx.resolveGenerateImage(ownFunderOf(caller), signal);
  } catch (err) {
    const error = new ImageryNotConfiguredError("imagery: no generateImage role is configured for this caller");
    error.cause = err;
    throw error;
  }
}

export function createEditImage(ctx: ImageryContext, deps: { readonly runGeneration: RunGeneration }): ImageryService["editImage"] {
  return async (p: EditImageParams): Promise<GeneratedPicture> => {
    const imageBytes = await resolveSourceBytes(ctx, p.caller, p.source);
    // Every reference reads through the same owner gate as the source, so a picture the caller does not own refuses
    // the whole edit instead of reaching the model.
    const references = await Promise.all((p.referenceAssetIds ?? []).map(async (assetId) => (await ctx.readAsset(p.caller, assetId)).bytes));
    // `chatId` is the caller's claim about where the edit was made: it is recorded as provenance only for a chat the
    // caller takes part in, and dropped otherwise (the edit itself is the caller's own asset either way).
    const chatId = p.chatId !== undefined && (await ctx.callerInChat(p.caller, p.chatId)) ? p.chatId : null;
    const resolution = await resolveOrThrow(ctx, p.caller, p.signal);
    // The capability gate — the asymmetric posture: an explicit edit on a non-edit model THROWS.
    if (!acceptsImageEdit(resolution.capability)) {
      throw new ImageEditUnsupportedError(`imagery: model "${resolution.connection.model}" cannot edit images (image.edit is not set)`);
    }
    assertSizeOffered(p.size, { model: resolution.connection.model, capability: resolution.capability });

    const outcome = await deps.runGeneration(
      {
        connection: resolution.connection,
        prompt: p.instruction,
        n: p.n ?? DEFAULT_IMAGE_COUNT,
        // Omit `size` by default — let the backend preserve the source dimensions (forcing a preset crops/distorts).
        ...(p.size !== undefined ? { size: SIZE_PRESETS[p.size] } : {}),
        ...statedRatioAndSeed(p),
        edit: { image: imageBytes, ...(p.mask !== undefined ? { mask: p.mask.bytes } : {}), ...(references.length > 0 ? { references } : {}) },
        signal: p.signal,
      },
      {
        owner: p.caller,
        chatId,
        mode: "free",
        subjectCharacterId: null,
        identityHash: null,
        prompt: p.instruction,
        negativePrompt: null,
        edited: true,
        automationDepth: 0,
      },
    );
    return {
      images: outcome.images,
      reused: false,
      // Any runner edit-strip belt warning that flowed up despite the domain gate (e.g. a dropped mask on a
      // wire with no inpaint channel — doc 03 §2.3).
      warnings: outcome.warnings,
    };
  };
}
