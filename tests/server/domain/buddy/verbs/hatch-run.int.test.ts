// @subject packages/server/src/domain/buddy/verbs/hatch-run.ts
// @subject packages/server/src/domain/buddy/persistence/hatch.ts
// The draw-your-own hatch run through the composed root and the tRPC door, with the image model scripted at its HTTP
// edge: the canonical image answers the generation, and each row answers an edit with poses drawn in code on the key
// the edit's own source picture carries. Approval is the server's, a failed row is redrawn alone, and the packed sheet
// joins the drawings and dresses the familiar.

import { spawn } from "node:child_process";
import type { BuddyHatchLock, BuddyOwnSheetRow } from "@orb/contracts/buddy";
import { BUDDY_HATCH_MIRRORS, BUDDY_OWN_PET_PACK, BUDDY_OWN_SHEET_ATLAS, BUDDY_OWN_SHEET_ROWS } from "@orb/contracts/buddy";
import { SIZE_PRESET_DIMENSIONS } from "@orb/contracts/imagery";
import { modelIdSchema } from "@orb/contracts/inference";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
} from "@orb/testkit/node/composed";
import sharp from "sharp";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { rowLayout } from "#server/domain/buddy/substrate/hatch/pipeline.ts";
import type { Rgba } from "#server/domain/buddy/substrate/hatch/raster.ts";
import { buddyModel } from "../buddy-model.ts";
import type { Color, Pose } from "../hatch-sprites.ts";
import { MAGENTA, makeSheet, rowPoses } from "../hatch-sprites.ts";

const IMAGE_MODEL = modelIdSchema.parse("buddy-hatch-image");
const SLOW = { tags: ["slow" as const], timeout: 600_000 };
const LOCK: BuddyHatchLock = {
  identity: "a round grey blob with a black outline and one green square on its belly",
  expression: "no face",
  style: "flat colour, thick black outline, no shading",
  view: "front view, standing on the ground",
};
// A background that is no key: the model painted the sheet grey-blue, so nothing comes off it.
const PAINTED: Color = [90, 110, 140, 255];
const REDRAW_SHIFT = 8;
const MIRRORED_ROW = "running-left" satisfies keyof typeof BUDDY_HATCH_MIRRORS;
const DRAWN_ROWS = BUDDY_OWN_SHEET_ROWS.filter((row) => row !== MIRRORED_ROW);

/** One scripted edit: the row it draws, and what goes wrong with it if anything. */
interface RowReply {
  readonly row: BuddyOwnSheetRow;
  readonly poses?: readonly Pose[];
  readonly background?: Color;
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
function hatchWire(rows: { readonly take: () => RowReply }): { readonly execute: typeof fetch; readonly edits: string[]; readonly generations: number[] } {
  const edits: string[] = [];
  const generations: number[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, IMAGE_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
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
      return imageResponse(await rowSheet(reply, await sourceKey(request)));
    }
    return await provider.execute(request);
  };
  return { execute, edits, generations };
}

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

async function drawer(
  root: ServerTestHarness,
): Promise<{ readonly caller: Caller; readonly principal: Awaited<ReturnType<ServerTestHarness["principalFor"]>> }> {
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const image = await root.services.connection.create({
    principal,
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: IMAGE_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { imageEdit: true, context: { window: 32_000 }, output: { modalities: ["image"] } },
      features: { detectServer: false, images: "images-api" },
    },
  });
  await root.services.connection.setBinding({ principal, task: "generateImage", connectionId: image.id });
  return { caller: await root.internalCallerFor(member.id), principal };
}

async function switchOn(root: ServerTestHarness): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
}

const refused = (code: string): { readonly cause: { readonly code: string } } => ({ cause: { code } });

test("no row is drawn before the canonical image is approved, and a redrawn canonical takes its approval and rows with it", SLOW, async () => {
  using plan = finiteReplies<RowReply>("rows", [{ row: "idle" }]);
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller } = await drawer(root);
  const { caller: other } = await drawer(root);

  await expect(caller.buddy.hatchRun()).resolves.toBeNull();
  const started = await caller.buddy.startHatch({ lock: LOCK, symmetric: true });
  // The canonical image, then every row but the one a symmetric design mirrors.
  expect(started).toMatchObject({ lock: LOCK, canonical: null, callsOwed: 1 + DRAWN_ROWS.length });
  await expect(caller.buddy.drawHatchRow({ row: "idle" })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNotApproved));

  const drawn = await caller.buddy.drawHatchCanonical();
  const first = drawn.canonical?.assetId;
  expect(drawn.canonical).toMatchObject({ approved: false });
  await expect(caller.buddy.drawHatchRow({ row: "idle" })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNotApproved));
  // Another user has no run, so the caller's canonical image is nothing they can approve.
  await expect(other.buddy.hatchRun()).resolves.toBeNull();
  if (first === undefined) {
    throw new Error("the canonical image was not drawn");
  }
  await expect(other.buddy.approveHatchCanonical({ canonicalAssetId: first })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNoRun));
  expect(wire.edits).toStrictEqual([]);

  const approved = await caller.buddy.approveHatchCanonical({ canonicalAssetId: first });
  expect(approved).toMatchObject({ canonical: { assetId: first, approved: true }, callsOwed: DRAWN_ROWS.length });
  await caller.buddy.drawHatchRow({ row: "idle" });
  await expect(caller.buddy.hatchRun()).resolves.toMatchObject({ rows: { idle: { kind: "drawn" } } });

  // A new canonical image is a new pet: the old approval and the row drawn from it go, and the old one is stale.
  const redrawn = await caller.buddy.drawHatchCanonical();
  expect(present(redrawn.canonical).assetId).not.toBe(first);
  expect(redrawn).toMatchObject({ canonical: { approved: false }, rows: { idle: { kind: "missing" } }, callsOwed: 1 + DRAWN_ROWS.length });
  await expect(caller.buddy.approveHatchCanonical({ canonicalAssetId: first })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchStale));
  await expect(caller.buddy.drawHatchRow({ row: "idle" })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNotApproved));
  expect(wire.edits).toStrictEqual(["idle"]);
});

test("a run packs to one sheet the familiar wears, and a failed row is redrawn alone before it packs", SLOW, async () => {
  using plan = finiteReplies<RowReply>("rows", [
    ...DRAWN_ROWS.map((row): RowReply => (row === "waving" ? { row, background: PAINTED } : { row })),
    { row: "waving" },
  ]);
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller, principal } = await drawer(root);
  await caller.buddy.startHatch({ lock: LOCK, symmetric: true });
  const canonical = (await caller.buddy.drawHatchCanonical()).canonical?.assetId;
  if (canonical === undefined) {
    throw new Error("the canonical image was not drawn");
  }
  await caller.buddy.approveHatchCanonical({ canonicalAssetId: canonical });

  // The mirror needs its counterpart drawn first.
  await expect(caller.buddy.mirrorHatchRow({ row: MIRRORED_ROW })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNoMirror));
  const draws = new Map<BuddyOwnSheetRow, Awaited<ReturnType<Caller["buddy"]["drawHatchRow"]>>>();
  for (const row of DRAWN_ROWS) {
    draws.set(row, await caller.buddy.drawHatchRow({ row }));
  }
  // The painted sheet is named at its own draw; a clean one names no error.
  expect(draws.get("waving")?.problems).toContain("background-kept");
  expect(present(draws.get("idle")).problems).not.toContain("background-kept");
  await expect(caller.buddy.packHatch()).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchIncomplete));
  const mirrored = await caller.buddy.mirrorHatchRow({ row: MIRRORED_ROW });
  expect(mirrored).toMatchObject({ rows: { [MIRRORED_ROW]: { kind: "mirrored", from: BUDDY_HATCH_MIRRORS[MIRRORED_ROW] } }, callsOwed: 0 });

  const failed = await caller.buddy.packHatch();
  expect(failed).toStrictEqual({ packed: false, problems: [{ row: "waving", problem: "background-kept" }] });
  await expect(caller.buddy.drawnPets()).resolves.toStrictEqual([]);

  // The redraw spends one call, on that row, and every other row keeps its sheet.
  const before = await caller.buddy.hatchRun();
  const again = await caller.buddy.drawHatchRow({ row: "waving" });
  expect(again.problems).not.toContain("background-kept");
  const after = await caller.buddy.hatchRun();
  expect(wire.edits).toStrictEqual([...DRAWN_ROWS, "waving"]);
  expect(after?.rows.waving).toStrictEqual({ kind: "drawn", sheetAssetId: again.sheetAssetId });
  expect({ ...after?.rows, waving: null }).toStrictEqual({ ...before?.rows, waving: null });
  expect(wire.generations).toHaveLength(1);

  const packed = await caller.buddy.packHatch();
  if (!packed.packed) {
    throw new Error(`the run did not pack: ${JSON.stringify(packed.problems)}`);
  }
  expect(packed.pet.pack).toBe(BUDDY_OWN_PET_PACK);
  await expect(caller.buddy.drawnPets()).resolves.toStrictEqual([{ ...packed.pet, number: 1 }]);
  // The packed sheet is the atlas the Den plays.
  const sheet = await root.services.assets.readOwnedAssetBytes(principal, packed.pet.sheetAssetId);
  const { width, height } = await sharp(Buffer.from(sheet.bytes)).metadata();
  expect([width, height]).toStrictEqual([BUDDY_OWN_SHEET_ATLAS.width, BUDDY_OWN_SHEET_ATLAS.height]);

  // The hatch form takes the packed sheet, and the familiar wears it.
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller), pet: packed.pet });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: packed.pet });
});
