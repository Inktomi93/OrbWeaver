// Stored media authorization precedes byte reads and deferred quality conversion.
import { MP4_MIME, PDF_MIME, PLAIN_TEXT_MIME } from "@orb/contracts/assets";
import type { AttachmentQuality } from "@orb/contracts/inference";
import { DEFAULT_ATTACHMENT_QUALITY } from "@orb/contracts/inference";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { HistoryMediaKind } from "@orb/inference";
import { sniffMime } from "@orb/kit/image-sniff";
import type { ResolveImageUrlOp } from "../contract/engine-context.ts";
import type { ImageRefAssets, MediaRoomAccess, ResolveMediaRefDeps } from "../contract/media-ref.ts";
import type { ResolvedMediaRef } from "../contract/results.ts";
import { hasMessageAssetLinkInChat } from "../persistence/message-asset-links.ts";
import { loadParticipants } from "../persistence/participants-read.ts";
import { presentAndEnabledHumanUserIdsOf } from "../substrate/participants-humans.ts";

const VIDEO_MIME_PREFIX = "video/";
const AUDIO_MIME_PREFIX = "audio/";
const TEXT_MIME_PREFIX = "text/";
const GIF_MIME = "image/gif";
// An external picture's type is unknown until it is fetched; the converter is asked about a picture of any type.
const EXTERNAL_IMAGE_MIME = "image/*";

export function createResolveMediaRef(input: DbAssemblyInput<ResolveMediaRefDeps>): ResolveImageUrlOp {
  const deps: ResolveMediaRefDeps = { ...input, db: databaseForOwner(input.db) };
  const room: MediaRoomAccess = {
    // The room's consent set narrowed to the owner's own present seat: the art gate's rule, so a disabled owner's
    // picture leaves the model context exactly where a departed owner's does.
    ownerConsents: async (userId, chatId) => {
      const ownerSeats = (await loadParticipants(deps.db, chatId)).filter((seat) => seat.userId === userId);
      return (await presentAndEnabledHumanUserIdsOf(deps, ownerSeats)).includes(userId);
    },
    isPlacedInRoom: (assetId, chatId) => hasMessageAssetLinkInChat(deps.db, chatId, assetId),
  };
  return (params) => resolveImageRefToUrl({ ...deps.assets, ...deps.mediaProcessing }, room, deps.forbidExternalMedia(), params);
}

/** Resolve a parsed media ref to its kind and ready/deferred URL, or `null` when blocked/gone. An `external` ref
 *  is blocked when `forbidExternalMedia` is set (the load itself is a tracking-pixel/exfil vector) and classifies
 *  as `image` (the attachment machinery never mints external refs, so the arm is defensive).
 *
 *  A stored asset needs BOTH room facts. Its owner is in the room's consent set (present and enabled), the host
 *  included: a turn run as a disabled host withholds the host's pictures like a departed owner's. And the room placed
 *  it ({@link MediaRoomAccess.isPlacedInRoom}). Presence alone would let any member's quote of an id read off a
 *  transcript send another member's picture to the model. The row's author is no proof either: the history
 *  squash folds adjacent user rows under the first row's slot id, and a host may edit a member's row. */
async function resolveImageRefToUrl(
  assets: ImageRefAssets,
  room: MediaRoomAccess,
  forbidExternalMedia: boolean,
  params: Parameters<ResolveImageUrlOp>[0],
): Promise<ResolvedMediaRef | null> {
  const { chatId, ref } = params;
  if (ref.kind === "external") {
    return forbidExternalMedia ? null : { url: ref.url, media: "image", mime: EXTERNAL_IMAGE_MIME };
  }
  const assetId = ref.assetId;
  const meta = await assets.assetCasRefById(assetId);
  if (!meta) {
    return null;
  }
  if (!((await room.ownerConsents(meta.ownerId, chatId)) && (await room.isPlacedInRoom(assetId, chatId)))) {
    return null;
  }
  const mime = meta.mime.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const quality = params.quality ?? DEFAULT_ATTACHMENT_QUALITY;
  const dataUrl = (type: string, outbound: Uint8Array): string => `data:${type};base64,${Buffer.from(outbound).toString("base64")}`;
  const videoMime = videoMimeOf(mime, meta.mime, quality.videoMaxResolution);
  const prepareVideo = async (bytes: Uint8Array): Promise<string> =>
    dataUrl(videoMime, await assets.prepareVideo(bytes, mime, quality.videoMaxResolution, { signal: params.signal }));
  // Only a GIF needs its bytes to be classified (its frame count says still or motion). Every other kind is read off
  // the stored type, which the upload door verifies against the bytes' signature (an internal writer may store without
  // that check; `entry/http/blob.ts` records it). So the bytes are read only once the wire admits the kind, and a
  // model that takes no recording never pays the read of one.
  if (mime === GIF_MIME) {
    const bytes = await assets.loadAssetBytes(assetId);
    if (!bytes) {
      return null;
    }
    return (await isAnimatedGif(assets, bytes))
      ? { media: "video", mime: videoMime, url: async () => await prepareVideo(bytes) }
      : { media: "image", mime, url: dataUrl(meta.mime, bytes) };
  }
  const media = storedMediaKind(mime);
  const outboundMime = media === "video" ? videoMime : outboundMimeOf(mime);
  return {
    media,
    mime: outboundMime,
    url: async (): Promise<string | null> => {
      const bytes = await assets.loadAssetBytes(assetId);
      if (!bytes) {
        return null;
      }
      return media === "video" ? await prepareVideo(bytes) : dataUrl(outboundMime, bytes);
    },
  };
}

// The type a video rides under: an animated GIF and any resized motion are prepared as MP4, an original keeps its own.
function videoMimeOf(baseMime: string, storedMime: string, resolution: AttachmentQuality["videoMaxResolution"]): string {
  return baseMime === GIF_MIME || resolution !== "original" ? MP4_MIME : storedMime;
}

// The type a still attachment rides under: its stored type, except that a text file of any subtype rides as plain
// text, the one text type the Anthropic document block takes and every other converter reads as text.
function outboundMimeOf(mime: string): string {
  return mime.startsWith(TEXT_MIME_PREFIX) ? PLAIN_TEXT_MIME : mime;
}

// The kind a stored attachment is, by its stored type: a recording, a document (a PDF or text), a video, else a picture.
function storedMediaKind(mime: string): HistoryMediaKind {
  if (mime.startsWith(AUDIO_MIME_PREFIX)) {
    return "audio";
  }
  if (mime === PDF_MIME || mime.startsWith(TEXT_MIME_PREFIX)) {
    return "file";
  }
  return mime.startsWith(VIDEO_MIME_PREFIX) ? "video" : "image";
}

async function isAnimatedGif(assets: ImageRefAssets, bytes: Uint8Array): Promise<boolean> {
  return sniffMime(bytes) === GIF_MIME && (await assets.frameCount(bytes)) > 1;
}
