// The shared generation tail both `generatePicture` (I1/I3) and `editImage` (I4) run: ONE `generateImage(req)`
// call (the provider fans out `n`, never a per-image loop) → materialize per image (base64 decode or SSRF-safe
// URL download) → store per image → provenance + economics in one batch → surface the runner's edit-strip warnings. The
// verb-specific parts (prompt resolution, reuse gate, the B3/edit capability gates, the request build) live in
// each verb; this is the spend-and-persist core, so the store-then-provenance GC ordering has ONE home. The
// composition root builds it once and hands it to both verbs, which never import each other.

import type { GeneratedPictureImage } from "@orb/contracts/imagery";
import type { ImageGenerationUsage, ProviderId } from "@orb/contracts/inference";
import { modelIdSchema } from "@orb/contracts/inference";
import { imageGenerationSpendDelta } from "@orb/contracts/stats";
import type { BatchStmt } from "@orb/db/query";
import { batchMany } from "@orb/db/query";
import type { GeneratedImage, ImageGenerateRequest } from "@orb/inference";
import type { ImageryCallId, ModelId, UserConnectionId } from "@orb/kit/ids";
import { sniffMime } from "@orb/kit/image-sniff";
import { GenerationFailedError } from "../contract/errors.ts";
import type { GenerationOutcome, GenerationProvenanceInput, RunGeneration } from "../contract/results.ts";
import type { ImageryContext } from "../contract/service.ts";
import { insertGenerationStatement } from "../persistence/queries.ts";

/** The fallback mime when neither the bytes nor the provider name an image type. */
const DEFAULT_IMAGE_MIME = "image/png";
/** `@orb/kit/image-sniff`'s "unrecognized signature" sentinel — the SAME table assets' `enforceMagic` uses. */
const OCTET_STREAM = "application/octet-stream";

/** The materialized bytes of one returned image + the provider's claimed media type (a sniff fallback). */
interface DecodedImage {
  readonly bytes: Uint8Array;
  readonly mediaType: string | undefined;
}

/** Decode one returned image to bytes: inline base64 → decode; provider URL → download via the injected
 *  SSRF-safe `fetchImage` port (the URL is provider-response-controlled, never fetched raw). `null` when
 *  the image carries neither shape or the download fails. */
async function materialize(ctx: ImageryContext, img: GeneratedImage, signal: AbortSignal): Promise<DecodedImage | null> {
  if (img.base64 !== undefined && img.base64.length > 0) {
    return { bytes: new Uint8Array(Buffer.from(img.base64, "base64")), mediaType: img.mediaType };
  }
  if (img.url !== undefined && img.url.length > 0) {
    const bytes = await ctx.fetchImage(img.url, signal);
    return bytes === null ? null : { bytes, mediaType: img.mediaType };
  }
  return null;
}

/** Store the bytes (kind `"generated"`) and build the provenance row's insert for the caller's batch (order
 *  matters — a crash before that batch leaves an unreferenced CAS blob the assets GC reaps benignly, never a
 *  provenance row pointing at nothing) beside the stored image. */
async function storeImage(
  ctx: ImageryContext,
  prov: GenerationProvenanceInput,
  gen: {
    readonly model: ModelId;
    readonly providerId: ProviderId;
    readonly connectionId: UserConnectionId;
    readonly costUsd: number | null;
    readonly usage: ImageGenerationUsage;
    readonly createdAt: number;
    readonly genTimeMs: number;
    readonly callId: ImageryCallId;
    readonly img: DecodedImage;
  },
): Promise<{ readonly image: GeneratedPictureImage; readonly provenance: BatchStmt }> {
  // Derive the claimed mime from the bytes via the shared `@orb/kit/image-sniff` table — the same one assets'
  // `enforceMagic` re-checks against. On the unrecognized sentinel, fall back to the provider mediaType then PNG.
  const sniffed = sniffMime(gen.img.bytes);
  const mime = sniffed === OCTET_STREAM ? (gen.img.mediaType ?? DEFAULT_IMAGE_MIME) : sniffed;
  const stored = await ctx.storeAsset({ principal: prov.owner, bytes: gen.img.bytes, kind: "generated", mime, automationDepth: prov.automationDepth });
  const generationId = ctx.newGenerationId();
  const provenance = insertGenerationStatement(ctx.db, {
    id: generationId,
    callId: gen.callId,
    assetId: stored.assetId,
    chatId: prov.chatId,
    mode: prov.mode,
    subjectCharacterId: prov.subjectCharacterId,
    identityHash: prov.identityHash,
    prompt: prov.prompt,
    negativePrompt: prov.negativePrompt,
    model: gen.model,
    providerId: gen.providerId,
    connectionId: gen.connectionId,
    costUsd: gen.costUsd,
    usage: gen.usage,
    edited: prov.edited,
    createdAt: gen.createdAt,
    genTimeMs: gen.genTimeMs,
  });
  return { image: { assetId: stored.assetId }, provenance };
}

/** The spend-and-persist tail over this context, for the composition root to hand to the verbs that run it. */
export function createRunGeneration(ctx: ImageryContext): RunGeneration {
  return (req, prov) => runGeneration(ctx, req, prov);
}

// Run one built request through the spend-and-persist tail. Zero decodable images ⇒ `GenerationFailedError`.
async function runGeneration(ctx: ImageryContext, req: ImageGenerateRequest, prov: GenerationProvenanceInput): Promise<GenerationOutcome> {
  const startedAt = ctx.now();
  const result = await ctx.generateImage(req);
  // The provider call is the timed sample; materializing a URL download below is not generation time.
  const genTimeMs = ctx.now() - startedAt;
  const model = modelIdSchema.parse(result.model);
  const decoded = (await Promise.all(result.images.map((img) => materialize(ctx, img, req.signal)))).filter((d): d is DecodedImage => d !== null);
  if (decoded.length === 0) {
    throw new GenerationFailedError("imagery: the image provider returned zero decodable images");
  }
  // Capture the clock ONCE so all n provenance rows share a `createdAt` — the reuse lookup groups a fanned-out
  // generation by that timestamp.
  const createdAt = ctx.now();
  const callId = ctx.newCallId();
  const images: GeneratedPictureImage[] = [];
  const stmts: BatchStmt[] = [];
  for (const img of decoded) {
    const stored = await storeImage(ctx, prov, {
      model,
      providerId: req.connection.providerId,
      connectionId: req.connection.connectionId,
      costUsd: result.usage.costUsd,
      usage: result.usage,
      createdAt,
      genTimeMs,
      callId,
      img,
    });
    images.push(stored.image);
    stmts.push(stored.provenance);
  }
  // THE SPEND DELTA IS BUILT FROM WHAT THE ROWS RECORD: the stats rebuild groups these rows by their shared
  // `callId` and calls this same builder, so the live write and a "Recompute now" cannot disagree.
  ctx.applyStatsDelta(
    stmts,
    ctx.db,
    imageGenerationSpendDelta({
      ownerId: prov.owner.userId,
      model,
      provider: req.connection.providerId,
      costUsd: result.usage.costUsd,
      costProvenance: result.usage.costProvenance,
      count: images.length,
      genTimeMs,
      now: createdAt,
    }),
  );
  await ctx.db.batch(batchMany(stmts));
  return { images, warnings: result.warnings };
}
