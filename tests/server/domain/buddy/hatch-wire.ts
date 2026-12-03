// The image model of a hatch run at its HTTP edge, for the suites that drive a run through a real root: generations draw
// the canonical pet on magenta, and each edit answers the next row of a finite plan, drawn in code on the key the edit's
// own source picture carries.
import type { BuddyHatchLock, BuddyOwnSheetRow } from "@orb/contracts/buddy";
import { SIZE_PRESET_DIMENSIONS } from "@orb/contracts/imagery";
import { modelIdSchema } from "@orb/contracts/inference";
import { CORPUS_EMBED_MODEL, CORPUS_EMBEDDING_VECTOR, CORPUS_TEXT_MODEL, createCorpusProviderExecution } from "@orb/testkit/node/composed";
import sharp from "sharp";
import { rowLayout } from "#server/domain/buddy/substrate/hatch/pipeline.ts";
import type { Rgba } from "#server/domain/buddy/substrate/hatch/raster.ts";
import { HATCH_LOCK_FORMAT_NAME } from "#server/domain/buddy/verbs/hatch-run.ts";
import type { Color, Pose } from "./hatch-sprites.ts";
import { MAGENTA, makeSheet, rowPoses } from "./hatch-sprites.ts";

export const HATCH_IMAGE_MODEL = modelIdSchema.parse("buddy-hatch-image");
export const LOCK: BuddyHatchLock = {
  identity: "a round grey blob with a black outline and one green square on its belly",
  expression: "no face",
  style: "flat colour, thick black outline, no shading",
  view: "front view, standing on the ground",
};
/** The text model's structured replies when it drafts the lock: the response format the draft asks for, answered with {@link LOCK}. */
export const LOCK_DRAFT_REPLIES: ReadonlyMap<string, string> = new Map([[HATCH_LOCK_FORMAT_NAME, JSON.stringify(LOCK)]]);
// A background that is no key: the model painted the sheet grey-blue, so nothing comes off it.
export const PAINTED: Color = [90, 110, 140, 255];
const REDRAW_SHIFT = 8;

/** One scripted edit: the row it draws, and what goes wrong with it if anything. */
export interface RowReply {
  readonly row: BuddyOwnSheetRow;
  readonly poses?: readonly Pose[];
  readonly background?: Color;
  /** Something the user does while the model is still drawing this row. */
  readonly meanwhile?: () => Promise<unknown>;
}

async function png(image: Rgba): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
      .png()
      .toBuffer(),
  );
}

function imageResponse(bytes: Uint8Array): Response {
  return new Response(`{"created":0,"data":[{"b64_json":${JSON.stringify(Buffer.from(bytes).toString("base64"))}}]}`, {
    headers: { "content-type": "application/json" },
  });
}

// The key the run asked for: the edit's source is the canonical character on a flat field of it, corner to corner.
async function sourceKey(request: Request): Promise<Color> {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Only the fixture-controlled SDK outbound request is parsed: the edit's source picture.
  const form = await request.formData();
  const image = form.get("image");
  if (!(image instanceof File)) {
    throw new Error("the edit sent no source picture");
  }
  const { data } = await sharp(Buffer.from(await image.arrayBuffer()))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const [r = 0, g = 0, b = 0, a = 0] = data.subarray(0, 4);
  return [r, g, b, a];
}

async function rowSheet(reply: RowReply, key: Color): Promise<Uint8Array> {
  const { preset, layout } = rowLayout(reply.row);
  const { width, height } = SIZE_PRESET_DIMENSIONS[preset];
  return await png(makeSheet(layout, reply.poses ?? rowPoses(reply.row), { background: reply.background ?? key, width, height }));
}

/** The image model at its HTTP edge: generations draw the canonical pet on magenta, edits spend the row plan. */
export function hatchWire(
  rows: { readonly take: () => RowReply },
  structuredReplies: ReadonlyMap<string, string> = new Map(),
  /** The physical body of every chat request the run sends, for a case that reads the prompt and format it carries. */
  onChat?: (requestBody: string) => void,
): { readonly execute: typeof fetch; readonly edits: string[]; readonly generations: number[] } {
  const edits: string[] = [];
  const generations: number[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, HATCH_IMAGE_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies,
    images: [],
    ...(onChat === undefined
      ? {}
      : {
          completion: (requestBody: string) => {
            onChat(requestBody);
          },
        }),
  });
  const execute: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    if (request.method === "POST" && path.endsWith("/images/generations")) {
      // Each drawing stands a little further right, so two drawings are two pictures and never one stored asset.
      const pose: Pose = { dx: generations.length * REDRAW_SHIFT };
      generations.push(generations.length);
      const { width, height } = SIZE_PRESET_DIMENSIONS.square;
      return imageResponse(await png(makeSheet({ columns: 1, rows: 1 }, [pose], { background: MAGENTA, width, height })));
    }
    if (request.method === "POST" && path.endsWith("/images/edits")) {
      const reply = rows.take();
      edits.push(reply.row);
      await reply.meanwhile?.();
      return imageResponse(await rowSheet(reply, await sourceKey(request)));
    }
    return await provider.execute(request);
  };
  return { execute, edits, generations };
}
