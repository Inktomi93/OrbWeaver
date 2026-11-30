// Asset seeds run the production verbs and return their outcomes; rows-tier twins in `rows/asset.ts` read the rows.

import { crc32, deflateSync } from "node:zlib";
import type { assets } from "@orb/db";
import type { AssetId } from "@orb/kit/ids";
import { writeCardChunk } from "@orb/kit/png-card-chunk";
import type { AssetsService } from "@orb/server/domain/assets";
import type { ServerProducerRoot } from "../server.ts";

export type AssetRow = typeof assets.$inferSelect;

const BASE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVR4nGM4ISeHFTEMLQkAkL9BAbKfPiIAAAAASUVORK5CYII=",
  "base64",
);

/** Distinct, deterministic image bytes for a real asset-store input. */
export function makeAssetBytes(assetId: AssetId): Uint8Array {
  return writeCardChunk(BASE_PNG, JSON.stringify({ fixtureAssetId: assetId }));
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const RGBA_BYTES = 4;
const BIT_DEPTH = 8;
const COLOR_TYPE_RGBA = 6;

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** A real transparent PNG of `width` x `height` pixels, with the asset id in a text chunk so each id stores distinct bytes. */
export function makeSizedImageBytes(assetId: AssetId, width: number, height: number): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(BIT_DEPTH, 8);
  header.writeUInt8(COLOR_TYPE_RGBA, 9);
  // Each scanline is a filter byte (0, none) then its zeroed pixels.
  const scanlines = Buffer.alloc(height * (1 + width * RGBA_BYTES));
  const png = Buffer.concat([PNG_SIGNATURE, pngChunk("IHDR", header), pngChunk("IDAT", deflateSync(scanlines)), pngChunk("IEND", Buffer.alloc(0))]);
  return writeCardChunk(png, JSON.stringify({ fixtureAssetId: assetId }));
}

export interface SeededAsset {
  readonly stored: Awaited<ReturnType<AssetsService["store"]>>;
}

/** Run the CAS-backed writer; its returned identity includes an existing owner's dedup winner. */
export async function seedAsset(root: ServerProducerRoot, params: Parameters<AssetsService["store"]>[0]): Promise<SeededAsset> {
  return { stored: await root.services.assets.store(params) };
}
