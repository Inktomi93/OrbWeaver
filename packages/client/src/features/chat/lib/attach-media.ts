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

import type { CarriedOnlyAttachmentType } from "@orb/contracts/assets";
import { CARRIED_ONLY_ATTACHMENT_TYPES, canonicalMimeOf, MP3_MIME, PDF_MIME, PLAIN_TEXT_MIME, WAV_MIME } from "@orb/contracts/assets";
import type { RoomInput } from "@orb/contracts/chat";
import type { UploadCaps } from "@orb/contracts/uploads";
import type { FileDropzoneRejection } from "@orb/ui/file-dropzone";
import { oversizeUploadMessage } from "#lib";
import { COMPOSER_ATTACH_NAMES } from "./composer-menu-names.ts";

const IMAGE_MIME_PREFIX = "image/";
/** The video containers the upload boundary sniffs — the ONE list the accept string and the gate share. */
const ATTACHABLE_VIDEO_TYPES: readonly string[] = ["video/mp4", "video/webm"];

/** Each carried-only type: the name a refusal lists it by, and which part of the attach row's name offers it. */
const CARRIED_ONLY = {
  [WAV_MIME]: { format: "WAV", offers: "audio" },
  [MP3_MIME]: { format: "MP3", offers: "audio" },
  [PDF_MIME]: { format: "PDF", offers: "pdf" },
  [PLAIN_TEXT_MIME]: { format: "TXT", offers: "text" },
} as const satisfies Readonly<Record<CarriedOnlyAttachmentType, { readonly format: string; readonly offers: "audio" | "pdf" | "text" }>>;

/** What the composer offers to attach in one room beside pictures and video: the types its route sends. */
export type AttachOffer = readonly CarriedOnlyAttachmentType[];

/** Pictures and video only: the offer before the room's read answers, and when it fails. */
export const MEDIA_ONLY_OFFER: AttachOffer = [];

/** The offer the room's read makes. */
export function attachOfferOf(input: RoomInput | null | undefined): AttachOffer {
  return input?.attachable ?? MEDIA_ONLY_OFFER;
}

/** The picker's native `accept` filter, derived from the same vocabulary the drop/paste gate tests. */
export function attachAcceptFor(offer: AttachOffer): string {
  return [`${IMAGE_MIME_PREFIX}*`, ...ATTACHABLE_VIDEO_TYPES, ...offer].join(",");
}

// The attach row's name by whether PDFs are offered, then text files, then recordings (index 1).
const ATTACH_NAME_BY_OFFER = {
  false: { false: [COMPOSER_ATTACH_NAMES.media, COMPOSER_ATTACH_NAMES.audio], true: [COMPOSER_ATTACH_NAMES.text, COMPOSER_ATTACH_NAMES.audioAndText] },
  true: { false: [COMPOSER_ATTACH_NAMES.pdf, COMPOSER_ATTACH_NAMES.audioAndPdf], true: [COMPOSER_ATTACH_NAMES.file, COMPOSER_ATTACH_NAMES.audioAndFile] },
} as const;

/** The attach control's name: what it attaches in this room, naming PDFs or text files alone when only one is offered. */
export function attachLabelFor(offer: AttachOffer): string {
  const has = (part: "audio" | "pdf" | "text"): "true" | "false" => (offer.some((type) => CARRIED_ONLY[type].offers === part) ? "true" : "false");
  return ATTACH_NAME_BY_OFFER[has("pdf")][has("text")][has("audio") === "true" ? 1 : 0];
}

/** The glyph the attach row shows: a picture where only pictures and video ride, else the kind the row adds. */
export function attachGlyphFor(offer: AttachOffer): "media" | "audio" | "file" {
  if (offer.some((type) => CARRIED_ONLY[type].offers !== "audio")) {
    return "file";
  }
  return offer.length > 0 ? "audio" : "media";
}

// The carried-only type a file is, read under the spelling the store keeps (a WAV a browser types `audio/x-wav`).
function carriedOnlyTypeOf(file: File): CarriedOnlyAttachmentType | null {
  const type = canonicalMimeOf(file.type);
  return CARRIED_ONLY_ATTACHMENT_TYPES.find((carried) => carried === type) ?? null;
}

// The formats a refusal names: the ones this room's offer takes, as "a A, B or C".
function offeredFormats(offer: AttachOffer): string {
  const formats = ["PNG", "JPG", "WEBP", "GIF", "MP4", "WEBM", ...offer.map((type) => CARRIED_ONLY[type].format)];
  return `a ${formats.slice(0, -1).join(", ")} or ${formats.at(-1) ?? ""}`;
}

// The refusal a file this room does not take earns — names the file and the formats that WOULD work (never a silent
// drop). A recording or file the room's model cannot take says that, since the format itself is fine elsewhere.
function unsupportedAttachMessage(file: File, offer: AttachOffer): string {
  const type = carriedOnlyTypeOf(file);
  if (type !== null && !offer.includes(type)) {
    return CARRIED_ONLY[type].offers === "audio"
      ? `${file.name} is a recording, and this room's model can't listen to audio`
      : `${file.name} can't be attached here: this room's connection doesn't send ${CARRIED_ONLY[type].format} files to its model`;
  }
  // The browser's own type is named, so a file whose extension looks offered says why it was not taken.
  const reported = file.type.length > 0 ? file.type : "no type";
  return `${file.name} can't be attached here: your browser reports it as ${reported}. Attach ${offeredFormats(offer)}`;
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

// Whether this room's offer takes this file: any picture, a video container the upload door verifies, or an offered type.
function offers(file: File, offer: AttachOffer): boolean {
  const type = carriedOnlyTypeOf(file);
  return file.type.startsWith(IMAGE_MIME_PREFIX) || ATTACHABLE_VIDEO_TYPES.includes(file.type) || (type !== null && offer.includes(type));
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
    if (!offers(file, offer)) {
      refusals.push(unsupportedAttachMessage(file, offer));
      continue;
    }
    const ceiling = file.type.startsWith(IMAGE_MIME_PREFIX) ? caps.image : caps.assetUpload;
    const oversize = oversizeUploadMessage(file, ceiling);
    if (oversize === undefined) {
      accepted.push(file);
    } else {
      refusals.push(oversize);
    }
  }
  return { accepted, refusals };
}
