// @subject packages/server/src/domain/assets/substrate/mime.ts
// @subject packages/server/src/entry/http/upload.ts
// Each asset kind stores only the media its consumers render, whatever the file claims and whoever stores it, and the
// upload route stores only the kinds it has a client door for; every other kind enters through its own door.
import type { AssetKind, AssetMedia } from "@orb/contracts/assets";
import {
  ASSET_KIND_MEDIA,
  ASSET_KINDS,
  ASSET_UPLOAD_REFUSAL_CODES,
  assetUploadRefusalSchema,
  MP3_MIME,
  storedAssetSchema,
  WAV_MIME,
} from "@orb/contracts/assets";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import { UPLOAD_FILE_FIELD } from "@orb/contracts/uploads";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { ASSET_UPLOAD_KINDS } from "@orb/server/domain/assets";
import { forEachNonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { NativeServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { magicBytes } from "@orb/testkit/node/helpers";
import { CSRF_HEADERS } from "./_body-limit-inputs.ts";

const UPLOAD_ROUTE = "/api/assets/upload";
const text = new TextEncoder();

// One file of each medium, its bytes carrying that medium's real signature, and the type it honestly claims.
const SAMPLES = {
  image: { bytes: magicBytes("png"), type: "image/png", name: "sample.png" },
  video: { bytes: magicBytes("mp4"), type: "video/mp4", name: "sample.mp4" },
  audio: { bytes: magicBytes("wav"), type: WAV_MIME, name: "sample.wav" },
  pdf: { bytes: text.encode("%PDF-1.4\n%sample\n"), type: "application/pdf", name: "sample.pdf" },
  zip: { bytes: magicBytes("zip"), type: "application/zip", name: "sample.zip" },
  text: { bytes: text.encode("a plain note"), type: "text/plain", name: "sample.txt" },
} as const satisfies Record<AssetMedia, { readonly bytes: Uint8Array; readonly type: string; readonly name: string }>;

// For each kind, a medium it stores (none for a kind nothing is stored as) and one it refuses.
const CASES = {
  card: { accepted: "image", refused: "text" },
  avatar: { accepted: "image", refused: "pdf" },
  export: { accepted: null, refused: "image" },
  generated: { accepted: "image", refused: "text" },
  gallery: { accepted: "image", refused: "video" },
  attachment: { accepted: "audio", refused: "zip" },
  document: { accepted: "pdf", refused: "image" },
  background: { accepted: "video", refused: "text" },
  plugin: { accepted: "zip", refused: "text" },
} as const satisfies Record<AssetKind, { readonly accepted: AssetMedia | null; readonly refused: AssetMedia }>;

async function ownerRoot(): Promise<NativeServerTestHarness> {
  return await createServerHarness({ env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" }, physicalPeer: () => "127.0.0.1" });
}

async function upload(root: NativeServerTestHarness, kind: AssetKind, media: AssetMedia): Promise<Response> {
  const sample = SAMPLES[media];
  const form = new FormData();
  form.set(UPLOAD_FILE_FIELD, new File([Uint8Array.from(sample.bytes)], sample.name, { type: sample.type }));
  form.set("kind", kind);
  return await root.http.request(UPLOAD_ROUTE, { method: "POST", headers: CSRF_HEADERS, body: form });
}

const refusalFor = (kind: AssetKind): string => {
  const media: readonly AssetMedia[] = ASSET_KIND_MEDIA[kind];
  return media.length === 1 && media[0] === "image" ? ASSET_UPLOAD_REFUSAL_CODES.notAnImage : ASSET_UPLOAD_REFUSAL_CODES.wrongMedia;
};

test.for(ASSET_KINDS)("the store keeps an asset of kind %s only of a medium its consumers render", async (kind) => {
  await using root = await ownerRoot();
  const principal = await root.principalFor(root.ownerId);
  const { accepted, refused } = CASES[kind];
  const refusedSample = SAMPLES[refused];

  await expect(root.app.assets.store({ automationDepth: 0, principal, bytes: refusedSample.bytes, kind, mime: refusedSample.type })).rejects.toMatchObject({
    refusal: refusalFor(kind),
  });
  expect(await root.app.assets.listOwned({ principal, kinds: [kind], limit: 1 })).toEqual([]);
  if (accepted === null) {
    return;
  }
  const acceptedSample = SAMPLES[accepted];
  const stored = await root.app.assets.store({ automationDepth: 0, principal, bytes: acceptedSample.bytes, kind, mime: acceptedSample.type });
  expect(Array.from((await root.app.assets.readOwnedAssetBytes(principal, stored.assetId)).bytes)).toEqual(Array.from(acceptedSample.bytes));
});

test.for(ASSET_UPLOAD_KINDS)("the upload route stores a file of kind %s of a medium it renders and refuses one it does not, with its code", async (kind) => {
  await using root = await ownerRoot();
  const { accepted, refused } = CASES[kind];

  const refusedResponse = await upload(root, kind, refused);
  expect(refusedResponse.status).toBe(HTTP_STATUS.unsupportedMediaType);
  expect(assetUploadRefusalSchema.parse(await refusedResponse.json()).reason).toBe(refusalFor(kind));

  const acceptedResponse = await upload(root, kind, accepted);
  expect(acceptedResponse.status).toBe(HTTP_STATUS.ok);
  storedAssetSchema.parse(await acceptedResponse.json());
});

test("the upload route stores a picture only under one bare type, never a type list or a type with a parameter", async () => {
  await using root = await ownerRoot();
  const picture = SAMPLES.image;
  const send = async (type: string): Promise<{ readonly status: number; readonly reason: string | undefined }> => {
    const form = new FormData();
    form.set(UPLOAD_FILE_FIELD, new File([Uint8Array.from(picture.bytes)], picture.name, { type }));
    form.set("kind", "attachment");
    const response = await root.http.request(UPLOAD_ROUTE, { method: "POST", headers: CSRF_HEADERS, body: form });
    if (response.status === HTTP_STATUS.ok) {
      storedAssetSchema.parse(await response.json());
      return { status: response.status, reason: undefined };
    }
    return { status: response.status, reason: assetUploadRefusalSchema.parse(await response.json()).reason };
  };
  const refused = { status: HTTP_STATUS.unsupportedMediaType, reason: ASSET_UPLOAD_REFUSAL_CODES.contentRejected };

  expect({
    typeList: await send(`${picture.type}, text/plain`),
    parameterThenList: await send(`${picture.type};x=1, text/plain`),
    parameter: await send(`${picture.type}; name=x`),
    bare: await send(picture.type),
  }).toEqual({ typeList: refused, parameterThenList: refused, parameter: refused, bare: { status: HTTP_STATUS.ok, reason: undefined } });
});

test("the upload route stores a recording only under the type its signature bears out, and only as WAV or MP3", async () => {
  await using root = await ownerRoot();
  const send = async (format: Parameters<typeof magicBytes>[0], type: string): Promise<{ readonly status: number; readonly reason: string | undefined }> => {
    const form = new FormData();
    form.set(UPLOAD_FILE_FIELD, new File([Uint8Array.from(magicBytes(format))], `sample.${format}`, { type }));
    form.set("kind", "attachment");
    const response = await root.http.request(UPLOAD_ROUTE, { method: "POST", headers: CSRF_HEADERS, body: form });
    if (response.status === HTTP_STATUS.ok) {
      storedAssetSchema.parse(await response.json());
      return { status: response.status, reason: undefined };
    }
    return { status: response.status, reason: assetUploadRefusalSchema.parse(await response.json()).reason };
  };
  const stored = { status: HTTP_STATUS.ok, reason: undefined };
  const refused = { status: HTTP_STATUS.unsupportedMediaType, reason: ASSET_UPLOAD_REFUSAL_CODES.contentRejected };

  expect({
    wav: await send("wav", WAV_MIME),
    mp3: await send("mp3", MP3_MIME),
    wavClaimedMp3: await send("wav", MP3_MIME),
    mp3ClaimedWav: await send("mp3", WAV_MIME),
    unsupportedType: await send("wav", "audio/ogg"),
    // A RIFF container of another form type, and a frame with MP3's sync byte but another layer.
    webpClaimedWav: await send("webp", WAV_MIME),
    aacClaimedMp3: await send("aac", MP3_MIME),
    // The spellings browsers give the same recordings are stored under the type they name, and still sniffed.
    wavAsXWav: await send("wav", "audio/x-wav"),
    mp3AsMp3: await send("mp3", "audio/mp3"),
    mp3ClaimedXWav: await send("mp3", "audio/x-wav"),
  }).toEqual({
    wav: stored,
    mp3: stored,
    wavClaimedMp3: refused,
    mp3ClaimedWav: refused,
    unsupportedType: refused,
    webpClaimedWav: refused,
    // No medium the store knows reads those bytes, so the attachment kind turns them away before the type check.
    aacClaimedMp3: { status: HTTP_STATUS.unsupportedMediaType, reason: ASSET_UPLOAD_REFUSAL_CODES.wrongMedia },
    wavAsXWav: stored,
    mp3AsMp3: stored,
    mp3ClaimedXWav: refused,
  });
});

forEachNonEmpty(
  ASSET_KINDS.filter((kind) => !ASSET_UPLOAD_KINDS.some((served) => served === kind)),
  "kinds with no client door on the upload route",
  (kind) => {
    test(`the upload route refuses an asset of kind ${kind}, even of a medium that kind stores, since no client door uploads it there`, async () => {
      await using root = await ownerRoot();
      const principal = await root.principalFor(root.ownerId);
      const { accepted } = CASES[kind];
      const response = await upload(root, kind, accepted ?? CASES[kind].refused);
      expect(response.status).toBe(HTTP_STATUS.badRequest);
      await response.arrayBuffer();
      expect(await root.app.assets.listOwned({ principal, kinds: [kind], limit: 1 })).toEqual([]);
    });
  },
);
