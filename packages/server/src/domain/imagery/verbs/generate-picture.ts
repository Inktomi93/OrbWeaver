// The generatePicture orchestrator (doc 02 §1): step 2 B2 reuse gate (short-circuit before any provider
// call) → step 3 resolve role + capability (a host with no image connection refuses before any paid call) →
// step 4 resolve the prompt (user | captioned | extracted) → step 5 prefix belt → step 6 negative + size →
// step 7 B3 avatar-reference gate (drop-with-warning when the model can't edit — doc 03 §3) → steps 8-12 the
// shared generation tail (`runGeneration`). The store-then-provenance GC ordering + materialization live in
// `generate-core` (one home, shared with `editImage`).

import type { RoomRunAs } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import { ownFunderOf } from "@orb/contracts/identity";
import type { GeneratedPicture, GeneratePictureParams, ImageryWarning, PromptSource, RoomPicture, RoomPictureParams } from "@orb/contracts/imagery";
import { isPortraitMode } from "@orb/contracts/imagery";
import type { GenerationCapability } from "@orb/contracts/inference";
import { acceptsImageEdit, WARNING_CODE } from "@orb/contracts/inference";
import type { ImageGenerateRequest } from "@orb/inference";
import type { CharacterId, HostOwnedAssetId } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { ImageryNotConfiguredError } from "../contract/errors.ts";

import type { ReuseRow, RunGeneration } from "../contract/results.ts";
import type { ImageryContext, ImageryService, ResolvedGenerateImage, ResolvePrompt } from "../contract/service.ts";
import { findReusableGeneration } from "../persistence/queries.ts";
import { identityHashFor } from "../substrate/identity-hash.ts";
import { assertSizeOffered, defaultSizeFor, SIZE_PRESETS, statedRatioAndSeed } from "../substrate/size.ts";
import { composeNegative, ensurePrefix } from "../substrate/templates.ts";

/** Default fan-out when the caller omits `n` (the wire clamps to 1..4). */
const DEFAULT_IMAGE_COUNT = 1;

/** Resolve the generateImage role + the capability of the SAME model the request will hit (one resolution so
 *  the B3 gate and the request build read the same model). A resolve failure wraps into `ImageryNotConfiguredError`. */
async function resolveGenerateImageOrThrow(
  ctx: ImageryContext,
  p: GeneratePictureParams,
  runAs: Principal,
  signal: AbortSignal,
): Promise<ResolvedGenerateImage> {
  try {
    return await (p.actor === undefined ? ctx.resolveGenerateImage(runAs, signal) : ctx.resolveGenerateImage(runAs, signal, p.actor));
  } catch (err) {
    // A member cannot fix the host's connection, so the refusal names whose connection is missing.
    const whose = runAs.userId === p.caller.userId ? "this caller" : "the room host";
    const error = new ImageryNotConfiguredError(`imagery: no generateImage role is configured for ${whose}`);
    error.cause = err;
    throw error;
  }
}

/** The B3 gate's resolved reference: the avatar bytes routed onto the plain img2img INIT channel (`image`). */
interface AvatarReference {
  readonly image?: Uint8Array;
}

/** Step 7 — B3 avatar-reference gate (doc 03 §3): condition a portrait generation on the subject's avatar for
 *  identity consistency. Applies only to a subject (portrait) mode carrying `useAvatarReference`; absent avatar
 *  ⇒ skip silently; a model without `image.edit` ⇒ drop-with-warning (the asymmetric posture — never
 *  throws, unlike `editImage`). The avatar rides the img2img INIT channel (`image`). The card and the bytes are
 *  read as the run-as principal, which is the host only for a subject the room seats (`resolveRoomRunAs`). */
async function avatarReferenceGate(
  ctx: ImageryContext,
  p: GeneratePictureParams,
  resolution: { readonly model: string; readonly capability: GenerationCapability },
  subject: { readonly runAs: Principal; readonly characterId: CharacterId | null },
): Promise<{ readonly edit: AvatarReference | undefined; readonly warnings: readonly ImageryWarning[] }> {
  const { runAs, characterId } = subject;
  if (p.useAvatarReference !== true || characterId === null) {
    return { edit: undefined, warnings: [] };
  }
  const card = await ctx.getCard(runAs, characterId);
  if (card.avatarAssetId === null) {
    return { edit: undefined, warnings: [] };
  }
  if (!acceptsImageEdit(resolution.capability)) {
    return {
      edit: undefined,
      warnings: [{ code: WARNING_CODE.imageEditDropped, detail: `${resolution.model} lacks image-edit; generated without the avatar reference` }],
    };
  }
  const { bytes } = await ctx.readAsset(runAs, card.avatarAssetId);
  // The avatar rides the img2img init channel.
  const edit: AvatarReference = { image: bytes };
  return { edit, warnings: [] };
}

/** Compose the runner `edit` payload from the B3 avatar reference (img2img `image`). Absent ⇒ `undefined`
 *  (a plain txt2img). */
function composeEdit(reference: AvatarReference | undefined): ImageGenerateRequest["edit"] {
  if (reference === undefined) {
    return;
  }
  return {
    ...(reference.image !== undefined ? { image: reference.image } : {}),
  };
}

/** The step-3 resolution the ORCHESTRATOR runs: a `prompt` override or `mode:"free"` is the user's literal
 *  words (source "user", zero side-LLM spend); otherwise the extraction/caption lanes run (chatId required —
 *  the shaper's history scope). */
async function orchestratorPrompt(
  resolvePrompt: ResolvePrompt,
  p: GeneratePictureParams,
  room: Pick<RoomRunAs, "principal" | "funder">,
  signal: AbortSignal,
): Promise<{ readonly prompt: string; readonly source: PromptSource }> {
  const userPrompt = p.prompt?.trim() ?? "";
  if (p.mode === "free") {
    if (userPrompt.length === 0) {
      throw new ImageryNotConfiguredError('imagery: "free" mode requires a prompt');
    }
    return { prompt: userPrompt, source: "user" };
  }
  if (userPrompt.length > 0) {
    // A prompt override on a template mode — specific intent, used verbatim (no extraction, doc 02 §1 step 3).
    return { prompt: userPrompt, source: "user" };
  }
  // THE CHAT REQUIREMENT LIVES A FRAME DOWN (C5), never as an early guard here, which would refuse
  // EVERY template mode without a chat — including the CAPTION modes, which read the subject's avatar and
  // never touch a chat at all, and which are therefore the only image modes an owner-global automation rule
  // can use. `resolvePrompt` dispatches caption-vs-extraction, so the requirement belongs on the extraction
  // branch (`extract-prompt.ts::extractText`), where it can name the mode that actually needs a room.
  return await resolvePrompt({
    caller: p.caller,
    runAs: room.principal,
    funder: room.funder,
    ...(p.chatId === undefined ? {} : { chatId: p.chatId }),
    mode: p.mode,
    subjectCharacterId: p.subjectCharacterId,
    timeZone: p.timeZone,
    signal,
  });
}

/** The B2 hit path (doc 03 §4.4): rebuild the picture from a prior generation's stored rows — zero provider
 *  calls, `reused: true`. */
function reusedResult(hits: readonly ReuseRow[]): GeneratedPicture {
  return { images: hits.map((h) => ({ assetId: h.assetId })), reused: true, warnings: [] };
}

function customizesPicture(p: GeneratePictureParams): boolean {
  return (
    (p.n ?? DEFAULT_IMAGE_COUNT) > DEFAULT_IMAGE_COUNT ||
    p.size !== undefined ||
    p.aspectRatio !== undefined ||
    p.seed !== undefined ||
    (p.negative?.trim() ?? "").length > 0
  );
}

/** Step 2 (doc 03 §4.4): the B2 reuse gate + the identity hash the miss path stores. Runs only for a portrait
 *  mode with a subject and no prompt override. Returns the hit picture (short-circuit) or null, plus the
 *  `identityHash` the new rows store so the NEXT prefer-call hits. */
async function reuseGate(
  ctx: ImageryContext,
  p: GeneratePictureParams,
  room: RoomRunAs,
  subjectCharacterId: CharacterId | null,
): Promise<{ readonly identityHash: string | null; readonly hit: GeneratedPicture | null }> {
  const runAs = room.principal;
  const hasPromptOverride = (p.prompt?.trim() ?? "").length > 0;
  // The identity hash covers none of these knobs. A customized picture neither reads nor seeds the reuse rows,
  // or a plain request would later receive it.
  if (subjectCharacterId === null || hasPromptOverride || customizesPicture(p)) {
    return { identityHash: null, hit: null };
  }
  const card = await ctx.getCard(runAs, subjectCharacterId);
  const identityHash = identityHashFor(p.mode, subjectCharacterId, card.contentHash);
  if ((p.reuse ?? "prefer") === "never") {
    return { identityHash, hit: null };
  }
  // A caller who runs as someone else is a member running as the host, and searches only this room's pictures made
  // from their history floor on: the host's generations in another chat, or in this one before a floored member
  // joined, are not the member's to pull into the room. The run-as principal's own call searches every chat it owns.
  const roomChatId = p.room === true && runAs.userId !== p.caller.userId ? p.chatId : undefined;
  const hits = await findReusableGeneration(ctx.db, {
    ownerId: runAs.userId,
    subjectCharacterId,
    mode: p.mode,
    identityHash,
    ...(roomChatId === undefined ? {} : { chatId: roomChatId }),
    ...(room.reuseFloorAt === null ? {} : { createdSince: room.reuseFloorAt }),
  });
  return { identityHash, hit: hits.length > 0 ? reusedResult(hits) : null };
}

/** Step 1 — the gallery the pictures join: the requested character when the picture's owner (the run-as
 *  principal) owns it and the room's seat check lets the picture in, else none. Runs before any spend, so a picture
 *  never lands in the gallery of a character its owner does not hold or has withheld from members. */
async function galleryTarget(ctx: ImageryContext, p: GeneratePictureParams, room: RoomRunAs): Promise<CharacterId | null> {
  if (p.gallery === undefined || !room.mayJoinGallery) {
    return null;
  }
  const owned = await ctx.ownsCharacter(room.principal.userId, p.gallery.subjectCharacterId);
  return owned ? p.gallery.subjectCharacterId : null;
}

/** The last step — join each returned picture to its owner's gallery. Sequential: `n` is at most four, and
 *  each add is an idempotent upsert on the picture and the character. */
async function curate(ctx: ImageryContext, runAs: Principal, target: CharacterId | null, picture: GeneratedPicture): Promise<GeneratedPicture> {
  if (target === null) {
    return picture;
  }
  for (const image of picture.images) {
    await ctx.addToGallery(runAs, image.assetId, target);
  }
  return picture;
}

/** The principal the picture runs as. A room picture asks chat's one seat check (D298): the host for a member, after
 *  the room, seat and member-pictures checks, and the caller's own request Principal for the host. Every other
 *  lane runs as its caller (D204). The run-as principal funds, styles and owns the picture and reads the subject's
 *  card and avatar; the caller stays the extraction viewer. Runs first, so a refusal precedes every read and spend. */
async function runAsFor(ctx: ImageryContext, p: GeneratePictureParams): Promise<RoomRunAs> {
  return p.room === true
    ? await ctx.resolveRoomRunAs(p.caller, p.chatId, { mode: p.mode, subjectCharacterId: p.subjectCharacterId })
    : { principal: p.caller, funder: ownFunderOf(p.caller), reuseFloorAt: null, mayJoinGallery: true };
}

/** The one mint of {@link HostOwnedAssetId}. Every image of a room picture was stored or reused under `runAs`, which
 *  chat's `resolveRoomRunAs` answered as the room's host: new images are stored with `owner: runAs`, and the reuse
 *  gate searches only `runAs`'s own rows. */
function roomPicture(picture: GeneratedPicture): RoomPicture {
  return { ...picture, images: picture.images.map(({ assetId }) => ({ assetId: castId<HostOwnedAssetId>(assetId) })) };
}

type SignalledParams = GeneratePictureParams & { readonly signal: AbortSignal };

export function createGeneratePicture(ctx: ImageryContext, deps: GeneratePictureDeps): ImageryService["generatePicture"] {
  const generate = createGenerate(ctx, deps);
  function generatePicture(p: RoomPictureParams & { readonly signal: AbortSignal }): Promise<RoomPicture>;
  function generatePicture(p: SignalledParams): Promise<GeneratedPicture>;
  async function generatePicture(p: SignalledParams): Promise<GeneratedPicture> {
    const picture = await generate(p);
    return p.room === true ? roomPicture(picture) : picture;
  }
  return generatePicture;
}

// The verb's dependencies from the composition root.
interface GeneratePictureDeps {
  readonly resolvePrompt: ResolvePrompt;
  readonly runGeneration: RunGeneration;
}

function createGenerate(ctx: ImageryContext, deps: GeneratePictureDeps): (p: SignalledParams) => Promise<GeneratedPicture> {
  return async (p): Promise<GeneratedPicture> => {
    const room = await runAsFor(ctx, p);
    const runAs = room.principal;
    const target = await galleryTarget(ctx, p, room);
    // The subject the reuse gate + the provenance columns key on — only for a portrait mode carrying a subject.
    const subjectCharacterId = isPortraitMode(p.mode) && p.subjectCharacterId !== undefined ? p.subjectCharacterId : null;
    // Step 2: B2 reuse gate — a hit short-circuits before any provider call.
    const gate = await reuseGate(ctx, p, room, subjectCharacterId);
    if (gate.hit !== null) {
      return await curate(ctx, runAs, target, gate.hit);
    }
    const identityHash = gate.identityHash;

    // Step 3: resolve role + capability (one resolution — the B3 gate + the request build read the same model).
    // It precedes the prompt extraction, so a host with no image connection is refused before any paid call.
    const resolution = await resolveGenerateImageOrThrow(ctx, p, runAs, p.signal);
    assertSizeOffered(p.size, { model: resolution.connection.model, capability: resolution.capability });

    // Step 4: resolve the prompt (user | captioned | extracted).
    const resolved = await orchestratorPrompt(deps.resolvePrompt, p, room, p.signal);
    // Step 5: prefix belt — re-assert the mode's required opening on an extracted/captioned prompt; a user's
    // literal words are used verbatim.
    const prompt = resolved.source === "user" ? resolved.prompt : ensurePrefix(resolved.prompt, p.mode);
    // Step 6: compose negative (DEFAULT_NEGATIVE + user's, appended) + size (preset or the mode default).
    const negativePrompt = composeNegative(await ctx.resolveNegativeBase(runAs), p.negative);
    const size = SIZE_PRESETS[p.size ?? defaultSizeFor(p.mode)];

    // Step 7: B3 avatar-reference gate — an init image (or a drop-with-warning when the model can't edit).
    const reference = await avatarReferenceGate(
      ctx,
      p,
      { model: resolution.connection.model, capability: resolution.capability },
      { runAs, characterId: subjectCharacterId },
    );
    const edit = composeEdit(reference.edit);

    // Steps 8-12: the shared generation tail (generate → materialize → store+provenance → stats).
    const outcome = await deps.runGeneration(
      {
        connection: resolution.connection,
        prompt,
        n: p.n ?? DEFAULT_IMAGE_COUNT,
        negativePrompt,
        size,
        ...statedRatioAndSeed(p),
        ...(edit !== undefined ? { edit } : {}),
        signal: p.signal,
      },
      {
        owner: runAs,
        chatId: p.chatId ?? null,
        mode: p.mode,
        subjectCharacterId,
        identityHash,
        prompt,
        negativePrompt,
        edited: reference.edit !== undefined,
        automationDepth: p.automationDepth,
      },
    );
    return await curate(ctx, runAs, target, {
      images: outcome.images,
      reused: false,
      // B3's drop warning + any runner edit-strip belt warning that flowed up (doc 03 §2).
      // Every request carries a size, so a dropped size matters only when the caller chose it.
      warnings: [...reference.warnings, ...outcome.warnings.filter((warning) => p.size !== undefined || warning.code !== WARNING_CODE.imageSizeDropped)],
    });
  };
}
