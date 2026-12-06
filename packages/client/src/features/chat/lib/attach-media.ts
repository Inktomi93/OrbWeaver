// The composer's ONE attach vocabulary + per-file admissibility decision. Every attach entry point — the ✨
// menu's FileDropzone picker, a drag-drop onto the composer, a clipboard paste (#376) — funnels through
// `triageAttachFiles`, so the three gestures cannot drift in what they accept or how they refuse.
//
// It exists because the picker's `accept` attribute only filters the OS DIALOG. A drop and a paste hand the
// composer arbitrary bytes, so the type gate that was implicit in the dialog has to become explicit AND
// shared — a second hand-rolled accept list is the defect shape this module forecloses. The accept string
// the picker renders is DERIVED from the same tuples the predicate tests, so widening one widens both.
//
// Pictures and video are always offered: a model that cannot see one drops it from the turn with a warning. A
// recording or a file is offered only where the room's route carries it (`chat.getRoomInput`), because nothing else
// in the room would show one; a recording or file the room cannot carry is refused here, saying so.
//
// The video vocabulary is the two containers the upload boundary's magic sniff verifies
// (`domain/assets/substrate/mime.ts` — mp4's ftyp box, webm's EBML header); animated gif rides `image/*` and
// is classified video-for-the-model at the server resolve seam (#317). The recording and file vocabularies are the
// types the same sniff verifies and every route that carries the kind reads. Caps mirror the served `UploadCaps`: a
// picture clamps to the tighter admin-tunable image cap (`caps.image` is already `min(assetUpload, maxImageBytes)` —
// contracts/uploads), and every other kind rides the single-asset route ceiling alone. The server re-caps and
// magic-byte checks regardless; this is fail-fast honesty, never the trust boundary.

import { PDF_MIME, STORED_AUDIO_MIMES } from "@orb/contracts/assets";
import type { RoomInput } from "@orb/contracts/chat";
import type { GenerationInputModality } from "@orb/contracts/inference";
import type { UploadCaps } from "@orb/contracts/uploads";
import type { FileDropzoneRejection } from "@orb/ui/file-dropzone";
import { oversizeUploadMessage } from "#lib";
import { COMPOSER_ATTACH_NAMES } from "./composer-menu-names.ts";

const IMAGE_MIME_PREFIX = "image/";
/** The video containers the upload boundary sniffs — the ONE list the accept string and the gate share. */
const ATTACHABLE_VIDEO_TYPES: readonly string[] = ["video/mp4", "video/webm"];
const PLAIN_TEXT_MIME = "text/plain";

/** The kinds a composer attachment can be, each by the stored types the upload boundary verifies. */
type AttachKind = Exclude<GenerationInputModality, "text">;
/** The kinds only a route that carries them is offered. */
type CarriedOnlyKind = Extract<AttachKind, "audio" | "file">;

const CARRIED_ONLY_TYPES = {
  audio: STORED_AUDIO_MIMES,
  file: [PDF_MIME, PLAIN_TEXT_MIME],
} as const satisfies Readonly<Record<CarriedOnlyKind, readonly string[]>>;

/** What the composer offers to attach in one room: pictures and video always, and each carried-only kind its room's
 *  route carries. */
export interface AttachOffer {
  readonly audio: boolean;
  readonly file: boolean;
}

/** Pictures and video only: the offer before the room's read answers, and when it fails. */
export const MEDIA_ONLY_OFFER: AttachOffer = { audio: false, file: false };

/** The offer the room's carried input makes. */
export function attachOfferOf(input: RoomInput | null | undefined): AttachOffer {
  const carried = input?.carried ?? [];
  return { audio: carried.includes("audio"), file: carried.includes("file") };
}

/** The picker's native `accept` filter, derived from the same vocabulary the drop/paste gate tests. */
export function attachAcceptFor(offer: AttachOffer): string {
  return [
    `${IMAGE_MIME_PREFIX}*`,
    ...ATTACHABLE_VIDEO_TYPES,
    ...(offer.audio ? CARRIED_ONLY_TYPES.audio : []),
    ...(offer.file ? CARRIED_ONLY_TYPES.file : []),
  ].join(",");
}

/** The attach control's name: what it attaches in this room. */
export function attachLabelFor(offer: AttachOffer): string {
  if (offer.audio && offer.file) {
    return COMPOSER_ATTACH_NAMES.audioAndFile;
  }
  if (offer.audio) {
    return COMPOSER_ATTACH_NAMES.audio;
  }
  return offer.file ? COMPOSER_ATTACH_NAMES.file : COMPOSER_ATTACH_NAMES.media;
}

function kindOf(file: File): AttachKind | null {
  if (file.type.startsWith(IMAGE_MIME_PREFIX)) {
    return "image";
  }
  if (ATTACHABLE_VIDEO_TYPES.includes(file.type)) {
    return "video";
  }
  if ((CARRIED_ONLY_TYPES.audio as readonly string[]).includes(file.type)) {
    return "audio";
  }
  return (CARRIED_ONLY_TYPES.file as readonly string[]).includes(file.type) ? "file" : null;
}

// The formats a refusal names: the ones this room's offer takes, as "a A, B or C".
function offeredFormats(offer: AttachOffer): string {
  const formats = ["PNG", "JPG", "WEBP", "GIF", "MP4", "WEBM", ...(offer.audio ? ["WAV", "MP3"] : []), ...(offer.file ? ["PDF", "TXT"] : [])];
  return `a ${formats.slice(0, -1).join(", ")} or ${formats.at(-1) ?? ""}`;
}

// The refusal a file this room does not take earns — names the file and the formats that WOULD work (never a silent
// drop). A recording or file the room's model cannot take says that, since the format itself is fine elsewhere.
function unsupportedAttachMessage(file: File, offer: AttachOffer): string {
  const kind = kindOf(file);
  if (kind === "audio") {
    return `${file.name} is a recording, and this room's model can't listen to audio`;
  }
  if (kind === "file") {
    return `${file.name} is a file, and this room's model can't read files`;
  }
  return `${file.name} can't be attached here: attach ${offeredFormats(offer)}`;
}

/**
 * The refusal line one `FileDropzone` rejection earns, in the SAME voice the drop and paste gestures use.
 * The ✨ picker's zone gates on `accept` and on the route cap itself (#423), so its rejections never reach
 * `triageAttachFiles` — without this mapping the picker would speak a different, vaguer refusal for the same
 * file, and its own inline error line is invisible (the zone renders `hidden` inside the menu).
 */
export function dropzoneRefusalMessage(rejection: FileDropzoneRejection, sizeCeiling: number, offer: AttachOffer): string {
  if (rejection.reason === "type") {
    return unsupportedAttachMessage(rejection.file, offer);
  }
  return oversizeUploadMessage(rejection.file, sizeCeiling) ?? `${rejection.file.name} couldn't be attached`;
}

/** The refusal a drop/paste earns while the previous message is still in flight (the picker row is disabled
 *  in that window for the same reason: a mid-send attach is cleared by the send's own commit signal). */
export const ATTACH_BUSY_MESSAGE = "Wait for the message to send, then attach.";

// Whether this room's offer takes a file of this kind.
function offers(kind: AttachKind, offer: AttachOffer): boolean {
  return kind === "image" || kind === "video" || offer[kind];
}

export interface AttachTriage {
  /** The files that may be attached, in the order they arrived. */
  readonly accepted: readonly File[];
  /** One ready-to-surface refusal line per rejected file — the caller warns with each. */
  readonly refusals: readonly string[];
}

/**
 * Splits one batch of candidate files into attachable and refused-with-a-reason. Type is checked first (the
 * refusal the user can do nothing about), then the byte ceiling that applies to that file's kind.
 */
export function triageAttachFiles(files: readonly File[], caps: UploadCaps, offer: AttachOffer): AttachTriage {
  const accepted: File[] = [];
  const refusals: string[] = [];
  for (const file of files) {
    const kind = kindOf(file);
    if (kind === null || !offers(kind, offer)) {
      refusals.push(unsupportedAttachMessage(file, offer));
      continue;
    }
    const ceiling = kind === "image" ? caps.image : caps.assetUpload;
    const oversize = oversizeUploadMessage(file, ceiling);
    if (oversize === undefined) {
      accepted.push(file);
    } else {
      refusals.push(oversize);
    }
  }
  return { accepted, refusals };
}
