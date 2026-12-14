// domain/assets/substrate/mime — the `enforceMagic` dispatch. Given a CLAIMED mime and
// the raw bytes, verify the bytes match the claim BEFORE they enter the CAS (the upload boundary's byte-level
// defense; a mislabeled binary must fail here, never confusingly-late at extraction). Five families:
//   • `image/*` → the shared magic-signature sniff (`@orb/kit/image-sniff`); the sniffed mime must equal the claim.
//   • `video/*` → the container magic for the two we accept (BG-V video backgrounds AND chat
//     attachments): `video/mp4` = the ISO-BMFF `ftyp` box tag at byte 4; `video/webm` = the Matroska/WebM
//     EBML header magic at byte 0. Kit's sniff is image-only, so these dispatch here (the DBK-A belt
//     pattern — a signature check, never a conversion).
//   • `audio/*` → the two recording types chat attachments accept: `audio/wav` = a RIFF container of form `WAVE`;
//     `audio/mpeg` = an ID3v2 tag or a Layer III frame header at byte 0.
//   • `application/pdf` / the zip-container document mimes (docx/epub) → their own leading signatures (`%PDF`,
//     the ZIP local-file header `PK\x03\x04`) — kit's sniff is image-only, so these dispatch here.
//   • `text/*` → NO magic exists; the strongest cheap check a text format admits is a strict-UTF-8 decode
//     (binary garbage fails it). The upload size cap is the route/`maxBytes` belt, not re-checked here.
// A claim is one type: a comma-joined list is refused, and a picture or video claim must be the bare type.
// Throws `AssetContentRejectedError` (a person-facing reason + the operator detail) on any mismatch — the ONE
// verification point `storeBlob` calls when `enforceMagic` is set, and the one a bundle restore runs on its claims.

import type { AssetKind, AssetMedia, AssetUploadRefusalCode } from "@orb/contracts/assets";
import { ASSET_KIND_MEDIA, ASSET_UPLOAD_REFUSAL_CODES, MP3_MIME, MP4_MIME, PDF_MIME, WAV_MIME, WEBM_MIME } from "@orb/contracts/assets";
import type { SNIFFED_IMAGE_MIMES } from "@orb/kit/image-sniff";
import { APNG_MIME, sniffMime } from "@orb/kit/image-sniff";
import { readOwnKey } from "@orb/kit/objects";
import { AssetContentRejectedError } from "../contract/errors.ts";
import { STORED_AUDIO_MIMES } from "./index.ts";

const OCTET_STREAM = "application/octet-stream";
const IMAGE_PREFIX = "image/";
// Animated PNG shares the PNG byte signature — the acTL animation chunk sits past the signature, and the
// magic sniff is container-blind to it — so a browser-supplied `image/apng` claim always sniffs as
// `image/png`. This is the ONE legitimate claim≠sniff pair for images (animated backgrounds; BG-A).
const PNG_MIME = "image/png";
const TEXT_PREFIX = "text/";
const VIDEO_PREFIX = "video/";
const AUDIO_PREFIX = "audio/";
// A plugin bundle is stored under this type, which no signature arm below verifies.
const ZIP_ARCHIVE_MIME = "application/zip";
// What separates the entries of a type list. A browser can read a comma-joined `Content-Type` by its last entry.
const TYPE_LIST_SEPARATOR = ",";
// The OOXML/OPF zip containers we recognize (docx/epub are DB8 fast-follows; the belt ships with the design).
const ZIP_CONTAINER_MIMES = new Set(["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/epub+zip"]);
// Stored-XSS: active document/script mimes are NEVER a servable asset type — a stored blob is served
// from the app's own origin, where an HTML/SVG document runs scripts and a script type is `<script src>`-able
// with the owner's cookies. Reject them at the store boundary rather than relying on a family arm to happen to
// fail (text/html is valid UTF-8; an SVG carries no binary magic). The blob-serve route neutralizes the same
// classes at read for any write that did not enforce magic.
const ACTIVE_MIMES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "text/javascript",
  "application/javascript",
  "application/ecmascript",
  "text/ecmascript",
]);

// Leading byte signatures, spelled as their literal ASCII/control chars (escape sequences for the unprintable bytes; no numeric literals — the kit
// image-sniff avoids `noMagicNumbers` the same way). Each `charCodeAt` IS the signature byte.
const PDF_SIGNATURE = "%PDF"; // 0x25 0x50 0x44 0x46
const ZIP_SIGNATURE = "PK\x03\x04"; // 0x50 0x4b 0x03 0x04 — the ZIP local-file header
// ISO-BMFF: the `ftyp` box TAG (0x66 0x74 0x79 0x70) sits at byte 4, AFTER the 4-byte box size (mp4/m4v/mov share it).
const FTYP_SIGNATURE = "ftyp";
const FTYP_OFFSET = 4;
// Matroska/WebM: the EBML header magic at byte 0 — 0x1A 0x45 0xDF 0xA3 (the high bytes spelled as their code points).
const EBML_SIGNATURE = "\x1a\x45\xdf\xa3";
// WAV: a RIFF container whose form type at byte 8 is `WAVE`.
const RIFF_SIGNATURE = "RIFF";
const WAVE_SIGNATURE = "WAVE";
const WAVE_OFFSET = 8;
// MP3: an ID3v2 tag, or a bare MPEG audio frame. The frame header opens with eleven set sync bits, then the version
// (2.5, 2 or 1; never the reserved one) and the layer, which must be Layer III: so the second byte is one of six values,
// and an AAC ADTS stream (layer bits 00) never reads as MP3.
const ID3_SIGNATURE = "ID3";
const MPEG_SYNC_BYTE = "\xff".charCodeAt(0);
const MPEG_LAYER_III_SECOND_BYTES = "\xe2\xe3\xf2\xf3\xfa\xfb";

/** The base mime with any `; charset=…` parameter stripped and lowercased (browsers send `text/markdown; charset=utf-8`). */
function baseMime(mime: string): string {
  return (mime.split(";")[0] ?? "").trim().toLowerCase();
}

/** The upload-facing names of the image types the sniff accepts, for a refusal the person can act on. */
const IMAGE_NAMES = { "image/png": "PNG", "image/jpeg": "JPEG", "image/gif": "GIF", "image/webp": "WebP" } as const satisfies Record<
  (typeof SNIFFED_IMAGE_MIMES)[number],
  string
>;

// A claim is any string, so the read is by own key: a claimed type that is not one the sniff accepts names itself.
function imageName(mime: string): string {
  return readOwnKey(IMAGE_NAMES, mime) ?? mime;
}

/** The one refusal for bytes the store will not keep; `detail` is the operator's `message`. */
function refuse(reason: string, detail: string, refusal?: AssetUploadRefusalCode): never {
  throw new AssetContentRejectedError(reason, `assets.store: ${detail}`, refusal);
}

// The medium the bytes are, by their signature; null for bytes that are none of the media.
function mediaOf(bytes: Uint8Array): AssetMedia | null {
  if (sniffMime(bytes) !== OCTET_STREAM) {
    return "image";
  }
  if (matchesAt(bytes, FTYP_OFFSET, FTYP_SIGNATURE) || startsWith(bytes, EBML_SIGNATURE)) {
    return "video";
  }
  if (audioFormatOf(bytes) !== null) {
    return "audio";
  }
  if (startsWith(bytes, PDF_SIGNATURE)) {
    return "pdf";
  }
  if (startsWith(bytes, ZIP_SIGNATURE)) {
    return "zip";
  }
  return isValidUtf8(bytes) ? "text" : null;
}

// How a refusal names each medium to the person.
const MEDIA_NAMES = {
  image: "an image",
  video: "a video",
  audio: "a WAV or MP3 recording",
  pdf: "a PDF",
  zip: "a ZIP archive",
  text: "text",
} as const satisfies Record<AssetMedia, string>;
const MEDIA_LIST = new Intl.ListFormat("en", { type: "disjunction" });

/** A kind admits only bytes whose signature is a medium its consumers render (`ASSET_KIND_MEDIA`), whatever they claim
 *  to be and whether or not the caller asked for the claim to be checked. */
export function assertKindAdmits(bytes: Uint8Array, kind: AssetKind): void {
  const admitted: readonly AssetMedia[] = ASSET_KIND_MEDIA[kind];
  const media = mediaOf(bytes);
  if (media !== null && admitted.includes(media)) {
    return;
  }
  const detail = `a ${kind} asset must be ${admitted.join(" or ") || "nothing"} — its bytes are ${media ?? "no known medium"}`;
  if (admitted.length === 1 && admitted[0] === "image") {
    refuse("it is not a PNG, JPEG, GIF or WebP image", detail, ASSET_UPLOAD_REFUSAL_CODES.notAnImage);
  }
  const reason = admitted.length === 0 ? "that kind of file is not stored" : `its contents are not ${MEDIA_LIST.format(admitted.map((m) => MEDIA_NAMES[m]))}`;
  refuse(reason, detail, ASSET_UPLOAD_REFUSAL_CODES.wrongMedia);
}

/** The type a bundle restore stores its bytes under. The filename's kinds and type are claims nothing proved: every kind
 *  must admit the bytes, image bytes take the sniffed type unless the claim is one the signature bears out (an animated
 *  PNG keeps `image/apng`), a video claim of the container its bytes are is stored bare, and every other claim must pass
 *  {@link assertMagicMatches}, as at the upload door. The one
 *  exception is a ZIP stored as `application/zip`, as a plugin bundle is: that type has no signature arm. */
export function restoredMime(bytes: Uint8Array, kinds: readonly AssetKind[], claimedMime: string): string {
  for (const kind of kinds) {
    assertKindAdmits(bytes, kind);
  }
  const media = mediaOf(bytes);
  if (media === "image") {
    const sniffed = sniffMime(bytes);
    const base = baseMime(claimedMime);
    // An upload refuses a picture under the wrong image type; a restore keeps it, because its bytes come from this
    // app's own earlier store, where older import writers recorded a forced type.
    return imageClaimHolds(base, sniffed) ? base : sniffed;
  }
  // A video claim of the container its bytes are sheds its parameter as a picture's does: the stored type is one bare
  // type the blob route serves inline. Any other claim over video bytes still meets the signature check below.
  if (media === "video" && baseMime(claimedMime) === videoContainerOf(bytes)) {
    return baseMime(claimedMime);
  }
  if (!(media === "zip" && claimedMime === ZIP_ARCHIVE_MIME)) {
    assertMagicMatches(bytes, claimedMime);
  }
  return claimedMime;
}

/** True iff `bytes[offset..]` equals the given ASCII/byte signature (a short buffer simply fails to match). */
function matchesAt(bytes: Uint8Array, offset: number, signature: string): boolean {
  if (bytes.length < offset + signature.length) {
    return false;
  }
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

/** True iff `bytes` starts with the given ASCII/byte signature (a short buffer simply fails to match). */
function startsWith(bytes: Uint8Array, signature: string): boolean {
  return matchesAt(bytes, 0, signature);
}

// The video container the bytes are, by their leading magic; null for bytes that are neither.
function videoContainerOf(bytes: Uint8Array): typeof MP4_MIME | typeof WEBM_MIME | null {
  if (matchesAt(bytes, FTYP_OFFSET, FTYP_SIGNATURE)) {
    return MP4_MIME;
  }
  return startsWith(bytes, EBML_SIGNATURE) ? WEBM_MIME : null;
}

// The recording type the bytes are, by their leading magic; null for bytes that are neither.
function audioFormatOf(bytes: Uint8Array): (typeof STORED_AUDIO_MIMES)[number] | null {
  if (startsWith(bytes, RIFF_SIGNATURE) && matchesAt(bytes, WAVE_OFFSET, WAVE_SIGNATURE)) {
    return WAV_MIME;
  }
  const [first, second] = bytes;
  const frame = first === MPEG_SYNC_BYTE && second !== undefined && MPEG_LAYER_III_SECOND_BYTES.includes(String.fromCharCode(second));
  return startsWith(bytes, ID3_SIGNATURE) || frame ? MP3_MIME : null;
}

/** The `audio/*` arm — the two recording types we accept (chat attachments), by their leading magic. */
function assertAudioMagic(bytes: Uint8Array, base: string, claimedMime: string): void {
  const format = audioFormatOf(bytes);
  if (!STORED_AUDIO_MIMES.some((stored) => stored === base)) {
    refuse("that audio type is not accepted; use WAV or MP3", `cannot enforce magic for unsupported audio mime ${claimedMime}`);
  }
  if (format !== base) {
    refuse(
      `its contents are not ${base === WAV_MIME ? "a WAV" : "an MP3"} recording`,
      `magic-byte mismatch — claimed ${claimedMime}, sniffed ${format ?? "none"}`,
    );
  }
}

/** The `video/*` arm — the two container formats we accept (BG-V backgrounds + chat attachments), by
 *  their leading magic (never a decode/convert). */
function assertVideoMagic(bytes: Uint8Array, base: string, claimedMime: string): void {
  if (base === MP4_MIME) {
    if (!matchesAt(bytes, FTYP_OFFSET, FTYP_SIGNATURE)) {
      refuse("its contents are not an MP4 video", `magic-byte mismatch — claimed ${claimedMime}, missing the ISO-BMFF ftyp box`);
    }
    return;
  }
  if (base === WEBM_MIME) {
    if (!startsWith(bytes, EBML_SIGNATURE)) {
      refuse("its contents are not a WebM video", `magic-byte mismatch — claimed ${claimedMime}, missing the WebM/EBML header`);
    }
    return;
  }
  refuse("that video type is not accepted; use MP4 or WebM", `cannot enforce magic for unsupported video mime ${claimedMime}`);
}

/** True iff `bytes` decodes as strict UTF-8 (the text-family fallback — no signature exists for text). */
function isValidUtf8(bytes: Uint8Array): boolean {
  // the owner is `assertMagicMatches`: it reads this `false` and calls `refuse(...)`, an `AssetContentRejectedError`
  // whose reason the upload door shows the person. A fatal `TextDecoder` says invalid UTF-8 with a `TypeError`.
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch (error) {
    if (!(error instanceof TypeError)) {
      throw error;
    }
    return false;
  }
}

// Whether the sniffed image type bears out a claimed base type. The animated-PNG edge: `image/apng` bytes carry the
// PNG signature, so the png sniff matches it.
function imageClaimHolds(base: string, sniffed: string): boolean {
  return sniffed === base || (base === APNG_MIME && sniffed === PNG_MIME);
}

/** The `image/*` arm — sniff the bytes and require they equal the claim, with the one animated-PNG edge.
 *
 *  AVIF IS REFUSED HERE ON PURPOSE, and the asymmetry with `infra/network/image-guard` is the policy, not an
 *  oversight. `@orb/kit/image-sniff` KNOWS AVIF — `sniffImageBytes` parses its `ispe` extents
 *  structurally for the remote-fetch guard — but `sniffMime`'s union deliberately stops at PNG/JPEG/GIF/WebP,
 *  so a claimed `image/avif` upload fails the "no known image signature" arm above. The two belts answer
 *  different questions: this one is an ALLOW-LIST over bytes a user hands the CAS, where the accepted set is
 *  what the app is prepared to store, serve and re-encode through the variant pipeline; the image guard is a
 *  CAP over bytes the app fetched itself from a URL it did not choose, where AVIF is simply a fact of the web
 *  and the only question is "is this a decompression bomb". Widening the upload set is a product decision with
 *  three coupled sites (this arm, `SniffedMime`'s union, `entry/http/blob`; the plugin bundle-asset set derives from it),
 *  so it belongs in a row of its own — never as a side effect of teaching the sniff a new signature. */
function assertImageMagic(bytes: Uint8Array, base: string, claimedMime: string): void {
  const sniffed = sniffMime(bytes);
  if (sniffed === OCTET_STREAM) {
    refuse("its contents are not a PNG, JPEG, GIF or WebP image", `unrecognized magic bytes — claimed ${claimedMime}, no known image signature`);
  }
  if (!imageClaimHolds(base, sniffed)) {
    refuse(
      `its contents are a ${imageName(sniffed)} image, not the ${imageName(base)} it claims`,
      `magic-byte mismatch — claimed ${claimedMime}, sniffed ${sniffed}`,
    );
  }
}

// A picture or video is stored under the type the blob route serves it inline under, which it matches exactly, so the
// claim must be that bare type: no parameter, no other spelling. A text claim keeps its `charset`; text never serves inline.
function assertExactMediaType(base: string, claimedMime: string): void {
  if (claimedMime !== base) {
    refuse("that file type can't be stored", `refusing ${claimedMime} — a picture or video type is one bare type, ${base}`);
  }
}

/**
 * Verify the CLAIMED mime against the byte signature; throws on any mismatch. Dispatches on the claim's family so
 * documents (pdf/zip/text) are covered alongside images — kit's `sniffMime` recognizes images only.
 */
export function assertMagicMatches(bytes: Uint8Array, claimedMime: string): void {
  if (claimedMime.includes(TYPE_LIST_SEPARATOR)) {
    refuse("that file type can't be stored", `refusing a list of types ${claimedMime} — a stored asset has one type`);
  }
  const base = baseMime(claimedMime);

  // An active document/script type is never a servable asset — reject before any family check.
  if (ACTIVE_MIMES.has(base)) {
    refuse("that file type can't be stored", `refusing an executable/document mime ${claimedMime} — not a servable asset type`);
  }

  if (base.startsWith(IMAGE_PREFIX)) {
    assertExactMediaType(base, claimedMime);
    assertImageMagic(bytes, base, claimedMime);
    return;
  }

  if (base.startsWith(VIDEO_PREFIX)) {
    assertExactMediaType(base, claimedMime);
    assertVideoMagic(bytes, base, claimedMime);
    return;
  }

  if (base.startsWith(AUDIO_PREFIX)) {
    assertExactMediaType(base, claimedMime);
    assertAudioMagic(bytes, base, claimedMime);
    return;
  }

  if (base === PDF_MIME) {
    if (!startsWith(bytes, PDF_SIGNATURE)) {
      refuse("its contents are not a PDF", `magic-byte mismatch — claimed ${claimedMime}, missing the %PDF signature`);
    }
    return;
  }

  if (ZIP_CONTAINER_MIMES.has(base)) {
    if (!startsWith(bytes, ZIP_SIGNATURE)) {
      refuse("its contents are not the document it claims", `magic-byte mismatch — claimed ${claimedMime}, missing the zip-container signature`);
    }
    return;
  }

  if (base.startsWith(TEXT_PREFIX)) {
    if (!isValidUtf8(bytes)) {
      refuse("its contents are not readable text", `magic-byte mismatch — claimed ${claimedMime} but the bytes are not valid UTF-8`);
    }
    return;
  }

  refuse("that file type can't be stored", `cannot enforce magic for unverifiable mime ${claimedMime}`);
}
