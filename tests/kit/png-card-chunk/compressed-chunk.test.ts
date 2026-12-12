// @subject packages/kit/src/png-card-chunk/index.ts
// The read inflates a zTXt card chunk through the platform's DecompressionStream: an intact one reads as its card, and a
// corrupt zlib stream, whose error rejects both the write and the read side, is no card and leaves no rejection behind.
import process from "node:process";
import { crc32, deflateSync } from "node:zlib";
import { PNG_SIGNATURE } from "@orb/kit/image-sniff";
import { readCardChunk } from "@orb/kit/png-card-chunk";
import { expect, test } from "@orb/testkit/node";

// The IEND chunk: zero length, the type, and its fixed CRC-32.
const IEND = Uint8Array.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const KEYWORD = "ccv3";
const CARD = '{"spec":"chara_card_v3","spec_version":"3.0","data":{"name":"Harbor Keeper"}}';
// PNG's one zTXt compression method, deflate.
const DEFLATE_METHOD = 0;

// A PNG chunk with its CRC-32 over type and body, computed by Node's zlib, so the read takes it as intact.
function chunk(type: string, body: Uint8Array): Uint8Array {
  const typed = Uint8Array.from([...new TextEncoder().encode(type), ...body]);
  const out = new Uint8Array(typed.length + 8);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  out.set(typed, 4);
  view.setUint32(4 + typed.length, crc32(typed));
  return out;
}

function zTextChunk(stream: Uint8Array): Uint8Array {
  return chunk("zTXt", Uint8Array.from([...new TextEncoder().encode(KEYWORD), 0, DEFLATE_METHOD, ...stream]));
}

function png(...chunks: readonly Uint8Array[]): Uint8Array {
  return Uint8Array.from([...PNG_SIGNATURE, ...chunks.flatMap((part) => [...part]), ...IEND]);
}

const base64Card = new TextEncoder().encode(Buffer.from(CARD, "utf8").toString("base64"));

test("an intact zTXt card chunk inflates to its card", async () => {
  expect(await readCardChunk(png(zTextChunk(deflateSync(base64Card))), KEYWORD)).toBe(CARD);
});

test("a corrupt zlib stream is no card, and neither side's rejection escapes", async () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", record);
  try {
    const intact = deflateSync(base64Card);
    // A zlib header followed by bytes that are no deflate block: the stream errors on both sides.
    const corrupt = Uint8Array.from([...intact.subarray(0, 2), 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    expect(await readCardChunk(png(zTextChunk(corrupt)), KEYWORD)).toBeNull();
    // The truncated stream rejects too, and a later intact chunk is still the card.
    expect(await readCardChunk(png(zTextChunk(intact.subarray(0, intact.length - 6)), zTextChunk(intact)), KEYWORD)).toBe(CARD);
    // An unhandled rejection is reported on a later turn of the event loop.
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", record);
  }
});
