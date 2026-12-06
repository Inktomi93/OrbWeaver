// Stored media authorization precedes byte reads and deferred quality conversion.
import { PDF_MIME } from "@orb/contracts/assets";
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
const PLAIN_TEXT_MIME = "text/plain";
const GIF_MIME = "image/gif";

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
    return forbidExternalMedia ? null : { url: ref.url, media: "image" };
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
  const dataUrl = (outboundMime: string, outbound: Uint8Array): string => `data:${outboundMime};base64,${Buffer.from(outbound).toString("base64")}`;
  const prepareVideo = async (bytes: Uint8Array): Promise<string> => {
    const outbound = await assets.prepareVideo(bytes, mime, quality.videoMaxResolution, { signal: params.signal });
    return dataUrl(mime === GIF_MIME || quality.videoMaxResolution !== "original" ? "video/mp4" : meta.mime, outbound);
  };
  // Only a GIF needs its bytes to be classified (its frame count says still or motion). Every other kind is known
  // from the stored type, which the store wrote only after the bytes' signature matched, so its bytes are read only
  // once the wire admits the kind: a model that takes no recording never pays the read of one.
  if (mime === GIF_MIME) {
    const bytes = await assets.loadAssetBytes(assetId);
    if (!bytes) {
      return null;
    }
    return (await isAnimatedGif(assets, bytes))
      ? { media: "video", url: async () => await prepareVideo(bytes) }
      : { media: "image", url: dataUrl(meta.mime, bytes) };
  }
  const media = storedMediaKind(mime);
  return {
    media,
    url: async (): Promise<string | null> => {
      const bytes = await assets.loadAssetBytes(assetId);
      if (!bytes) {
        return null;
      }
      return media === "video" ? await prepareVideo(bytes) : dataUrl(outboundMimeOf(mime), bytes);
    },
  };
}

// The type a still attachment rides under: its stored type, except that a text file of any subtype rides as plain
// text, the one text type every route that carries a `file` reads (Anthropic's document block takes no other).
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
