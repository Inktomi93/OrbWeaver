// @subject packages/inference-next/src/plan/media.ts
// The outbound image-byte normalizer a hosted vision, embed or edit turn labels its `data:` URLs with. A static format a
// hosted decoder takes keeps its exact bytes and its own MIME; a GIF (animated, multi-frame) and bytes no signature names
// are decoded to a single-frame PNG through the injected transform; with no transform wired the bytes pass through labelled
// PNG. Each branch is one case, so a mutant that swaps a format's label or sends it through the decoder shows as a failure.
import { PNG_SIGNATURE } from "@orb/kit/image-sniff";
import { expect, test } from "@orb/testkit/node";
import { imageNormalizerFor, toImageUrl } from "#inference-next/plan/media.ts";

type Transform = NonNullable<Parameters<typeof imageNormalizerFor>[0]>;

const PNG = "image/png";
const JPEG = "image/jpeg";
const WEBP = "image/webp";

/** The magic bytes a signature starts with, then padding so the buffer reads as a file and not a bare header. */
function withHeader(header: readonly number[]): Uint8Array {
  return Uint8Array.from([...header, 1, 2, 3, 4, 5, 6, 7, 8]);
}

const ascii = (text: string): number[] => Array.from(text, (char) => char.codePointAt(0) ?? 0);

const JPEG_BYTES = withHeader([0xff, 0xd8, 0xff, 0xe0]);
const PNG_BYTES = withHeader([...PNG_SIGNATURE]);
// RIFF, a four-byte chunk size, then the WEBP form tag.
const WEBP_BYTES = withHeader([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP")]);
const GIF_87A = withHeader(ascii("GIF87a"));
const GIF_89A = withHeader(ascii("GIF89a"));
// A RIFF container whose form tag is not WEBP is a WAV, never a picture a hosted decoder takes.
const RIFF_WAV = withHeader([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WAVE")]);
const UNKNOWN = Uint8Array.from([0x00, 0x01, 0x02, 0x03]);

/** What the decoder returns, a PNG a hosted wire accepts. */
const DECODED = Uint8Array.from([...PNG_SIGNATURE]);

/** A transform that records every buffer it is handed, so a case can tell a decode from a passthrough. */
function recordingTransform(): { readonly transform: Transform; readonly handed: Uint8Array[] } {
  const handed: Uint8Array[] = [];
  return {
    handed,
    transform: (bytes): Promise<Uint8Array> => {
      handed.push(bytes);
      return Promise.resolve(DECODED);
    },
  };
}

const STATIC_FORMATS = [
  { format: "PNG", bytes: PNG_BYTES, mediaType: PNG },
  { format: "JPEG", bytes: JPEG_BYTES, mediaType: JPEG },
  { format: "WEBP", bytes: WEBP_BYTES, mediaType: WEBP },
] as const;

test.for(STATIC_FORMATS)("a $format buffer keeps its bytes and its own MIME and never reaches the decoder", async ({ bytes, mediaType }) => {
  const { transform, handed } = recordingTransform();
  const normalized = await imageNormalizerFor(transform)(bytes);
  expect(normalized.mediaType).toBe(mediaType);
  expect(normalized.bytes).toBe(bytes);
  expect(handed).toEqual([]);
});

const DECODED_INPUTS = [
  { what: "a GIF87a", bytes: GIF_87A },
  { what: "a GIF89a", bytes: GIF_89A },
  { what: "bytes no signature names", bytes: UNKNOWN },
  { what: "a RIFF container that is not WEBP", bytes: RIFF_WAV },
] as const;

test.for(DECODED_INPUTS)("$what is decoded to the transform's PNG and labelled PNG", async ({ bytes }) => {
  const { transform, handed } = recordingTransform();
  const normalized = await imageNormalizerFor(transform)(bytes);
  expect(handed).toEqual([bytes]);
  expect(normalized.mediaType).toBe(PNG);
  expect(normalized.bytes).toBe(DECODED);
});

test.for([...STATIC_FORMATS.map(({ format, bytes }) => ({ what: format, bytes })), ...DECODED_INPUTS])(
  "with no transform wired, $what passes through byte for byte, labelled PNG",
  async ({ bytes }) => {
    const normalized = await imageNormalizerFor(undefined)(bytes);
    expect(normalized.mediaType).toBe(PNG);
    expect(normalized.bytes).toBe(bytes);
  },
);

// Base64 of the buffers above, from the encoding's own table: ff d8 ff e0 then 1..8, and the PNG signature.
const JPEG_BASE64 = "/9j/4AECAwQFBgcI";
const DECODED_BASE64 = "iVBORw0KGgo=";

test("raw bytes become a data URL carrying the normalized MIME, and a string URL passes through untouched", async () => {
  const { transform, handed } = recordingTransform();
  const normalize = imageNormalizerFor(transform);
  expect(await toImageUrl(JPEG_BYTES, normalize)).toBe(`data:${JPEG};base64,${JPEG_BASE64}`);
  expect(await toImageUrl(GIF_89A, normalize)).toBe(`data:${PNG};base64,${DECODED_BASE64}`);
  expect(handed).toEqual([GIF_89A]);
  // The control: a string is a URL the wire already accepts, so it neither reaches the decoder nor gains a label.
  expect(await toImageUrl("https://example.test/a.gif", normalize)).toBe("https://example.test/a.gif");
  expect(handed).toHaveLength(1);
});
