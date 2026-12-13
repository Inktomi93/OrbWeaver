// verbs: the draw-your-own hatch run. The user approves an identity lock, then one canonical image drawn from it on
// their own image connection, then each row of the own-sheet atlas is drawn as an edit of that canonical image, never
// from text alone. The measuring code packs the rows to one validated sheet the Den plays.
//
// Every model call runs as its caller (no room), so the caller funds and owns each picture. Approval is the server's:
// a row is drawn, mirrored or packed only from the canonical image the run holds and the user approved, and the row
// write re-checks that in the same statement, so a canonical redrawn mid-call strands no row on the wrong image.
// SECURITY: the lock draft is the model's output, read only as the structured object the request constrains.

import type {
  BuddyHatchLock,
  BuddyHatchPackResult,
  BuddyHatchRowDraw,
  BuddyHatchRowProblem,
  BuddyHatchRowView,
  BuddyHatchRunView,
  BuddyOwnSheetRow,
  BuddyPet,
} from "@orb/contracts/buddy";
import { BUDDY_HATCH_MIRRORS, BUDDY_OWN_PET_PACK, BUDDY_OWN_SHEET_ROWS, buddyHatchLockSchema } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { ownFunderOf } from "@orb/contracts/identity";
import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import { resolveSideGenSampling, StructuredOutputError } from "@orb/inference";
import { DomainInternalFaultError, DomainOperationError } from "@orb/kit/errors";
import type { AssetId } from "@orb/kit/ids";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type {
  ApproveBuddyHatchParams,
  BuddyHatchParams,
  DraftBuddyHatchLockParams,
  DrawBuddyHatchParams,
  DrawBuddyHatchRowParams,
  MirrorBuddyHatchRowParams,
  StartBuddyHatchParams,
} from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { writePet } from "../persistence/companion.ts";
import type { HatchRunRecord } from "../persistence/hatch.ts";
import { approveCanonical, insertDrawnSheet, replaceHatchRun, selectHatchRun, writeCanonical, writeHatchRow } from "../persistence/hatch.ts";
import { chargeSpend } from "../persistence/spend.ts";
import { CANONICAL_KEY, HATCH_KEYS, HatchSheetError } from "../substrate/hatch/matte.ts";
import { extractRow, packHatchRun, prepareCanonical, referenceOnKey, rowLayout } from "../substrate/hatch/pipeline.ts";
import { canonicalPrompt, rowPrompt } from "../substrate/hatch/prompts.ts";
import { runSideTurn, sideTurnReplyOf } from "../substrate/side-turn.ts";

type HatchVerbs = Pick<
  BuddyService,
  "hatchRun" | "draftHatchLock" | "startHatch" | "drawHatchCanonical" | "approveHatchCanonical" | "drawHatchRow" | "mirrorHatchRow" | "packHatch"
>;

const PNG_MIME = "image/png";
const PACKED_SHEET_KIND = "generated";

/** The name the lock draft's response format carries on the wire. */
export const HATCH_LOCK_FORMAT_NAME = "buddy_hatch_lock";
const LOCK_FORMAT: ResponseFormat = { name: HATCH_LOCK_FORMAT_NAME, schema: projectJsonSchema(buddyHatchLockSchema) };

const LOCK_PROMPT =
  "You write the identity lock for a small animated desktop pet that an image model will draw many times. " +
  "Each field holds physical facts a stranger could check against a picture, never personality words, which an image model draws literally. " +
  "identity: species or body type, colours, markings, and countable features (how many ears, eyes, legs, tails). " +
  "expression: what the eyelids, pupils and mouth do. " +
  "style: the medium (pixel art, flat vector, painted), the outline, and the shading. " +
  "view: the camera angle and how the body faces it.";

function requireEnabled(ctx: BuddyContext): void {
  if (!ctx.getEffectiveConfig().buddyEnabled) {
    throw new DomainOperationError(BUDDY_OP_CODES.disabled, "the buddy is turned off on this server");
  }
}

function mirrorOf(row: BuddyOwnSheetRow): BuddyOwnSheetRow | undefined {
  return row in BUDDY_HATCH_MIRRORS ? BUDDY_HATCH_MIRRORS[row as keyof typeof BUDDY_HATCH_MIRRORS] : undefined;
}

function rowView(run: HatchRunRecord, row: BuddyOwnSheetRow): BuddyHatchRowView {
  const stored = run.rows.get(row);
  if (stored === undefined) {
    return { kind: "missing" };
  }
  const from = mirrorOf(row);
  if (stored.sheetAssetId === null && from !== undefined) {
    return { kind: "mirrored", from };
  }
  return stored.sheetAssetId === null ? { kind: "missing" } : { kind: "drawn", sheetAssetId: stored.sheetAssetId };
}

/** The run as the drawing steps read it, with the image calls it still needs. */
function hatchRunView(run: HatchRunRecord): BuddyHatchRunView {
  const rows = Object.fromEntries(BUDDY_OWN_SHEET_ROWS.map((row) => [row, rowView(run, row)])) as Record<BuddyOwnSheetRow, BuddyHatchRowView>;
  // A symmetric design mirrors its mirror rows for free, so they cost no call.
  const rowCalls = BUDDY_OWN_SHEET_ROWS.filter((row) => rows[row].kind === "missing" && !(run.symmetric && mirrorOf(row) !== undefined)).length;
  return {
    lock: run.lock,
    symmetric: run.symmetric,
    canonical: run.canonicalAssetId === null ? null : { assetId: run.canonicalAssetId, approved: run.canonicalApproved },
    rows,
    callsOwed: (run.canonicalApproved ? 0 : 1) + rowCalls,
  };
}

async function requireRun(ctx: BuddyContext, principal: Principal): Promise<HatchRunRecord> {
  requireEnabled(ctx);
  const run = await selectHatchRun(ctx.db, principal.userId);
  if (run === undefined) {
    throw new DomainOperationError(BUDDY_OP_CODES.hatchNoRun, "no hatch run is started");
  }
  return run;
}

async function requireApproved(ctx: BuddyContext, principal: Principal): Promise<HatchRunRecord & { readonly canonicalAssetId: AssetId }> {
  const run = await requireRun(ctx, principal);
  const { canonicalAssetId } = run;
  if (canonicalAssetId === null || !run.canonicalApproved) {
    throw new DomainOperationError(BUDDY_OP_CODES.hatchNotApproved, "the canonical image is not approved");
  }
  return { ...run, canonicalAssetId };
}

async function decodeAsset(ctx: BuddyContext, principal: Principal, assetId: AssetId): Promise<Awaited<ReturnType<BuddyContext["decodeRgba"]>>> {
  const { bytes } = await ctx.readOwnedAssetBytes(principal, assetId);
  return await ctx.decodeRgba(bytes);
}

async function viewAfter(ctx: BuddyContext, principal: Principal): Promise<BuddyHatchRunView> {
  return hatchRunView(await requireRun(ctx, principal));
}

function staleUnless(written: boolean): void {
  if (!written) {
    throw new DomainOperationError(BUDDY_OP_CODES.hatchStale, "the canonical image changed while this step ran");
  }
}

// What the measuring code finds wrong with one drawn sheet on its own, so a bad row is redrawn before the pack.
function rowProblems(
  row: BuddyOwnSheetRow,
  sheet: Awaited<ReturnType<BuddyContext["decodeRgba"]>>,
  key: ReturnType<typeof prepareCanonical>["key"],
): readonly BuddyHatchRowProblem[] {
  try {
    return extractRow(row, sheet, key, {}).problems;
  } catch (error) {
    if (error instanceof HatchSheetError) {
      return [error.problem];
    }
    throw error;
  }
}

async function packRun(ctx: BuddyContext, principal: Principal): Promise<BuddyHatchPackResult> {
  const run = await requireApproved(ctx, principal);
  const sheets = new Map<BuddyOwnSheetRow, Awaited<ReturnType<BuddyContext["decodeRgba"]>>>();
  const mirrored = new Set<keyof typeof BUDDY_HATCH_MIRRORS>();
  for (const row of BUDDY_OWN_SHEET_ROWS) {
    const view = rowView(run, row);
    if (view.kind === "missing") {
      throw new DomainOperationError(BUDDY_OP_CODES.hatchIncomplete, `the ${row} row is neither drawn nor mirrored`);
    }
    if (view.kind === "drawn") {
      sheets.set(row, await decodeAsset(ctx, principal, view.sheetAssetId));
    } else {
      mirrored.add(row as keyof typeof BUDDY_HATCH_MIRRORS);
    }
  }
  const outcome = packHatchRun({ canonical: await decodeAsset(ctx, principal, run.canonicalAssetId), sheets, mirrored });
  if (!outcome.packed) {
    return { packed: false, problems: outcome.problems };
  }
  const stored = await ctx.storeAsset({ principal, bytes: await ctx.encodePng(outcome.atlas), kind: PACKED_SHEET_KIND, mime: PNG_MIME, automationDepth: 0 });
  await insertDrawnSheet(ctx.db, principal.userId, stored.assetId, ctx.now());
  const pet = { pack: BUDDY_OWN_PET_PACK, sheetAssetId: stored.assetId } as const satisfies BuddyPet;
  // A hatched familiar wears its new sheet at once; before the hatch, the hatch form names it.
  const agentUserId = await ctx.findAgentPrincipal(principal.userId);
  if (agentUserId !== null) {
    await writePet(ctx.db, agentUserId, pet);
  }
  return { packed: true, pet, warnings: outcome.warnings };
}

async function draftLock(ctx: BuddyContext, { principal, brief, signal }: DraftBuddyHatchLockParams): Promise<BuddyHatchLock> {
  requireEnabled(ctx);
  const rc = await ctx.roleClientsFor(ownFunderOf(principal));
  const resolved = await rc.resolved("structured", signal);
  if (resolved === null) {
    throw new DomainOperationError(BUDDY_OP_CODES.hatchNoDraft, "no model is set to draft the lock");
  }
  const answer = await runSideTurn({ traceName: "buddy-hatch-lock", payloadSchema: buddyHatchLockSchema, prompt: brief }, async (prompt) => {
    const result = await rc.structured([{ systemPrompt: LOCK_PROMPT, userPrompt: prompt }], {
      ...resolveSideGenSampling(SIDE_GEN_POSTURES.buddy_hatch_lock),
      responseFormat: LOCK_FORMAT,
      signal,
    });
    return sideTurnReplyOf(result);
  });
  // Every side turn is charged, a reply that answered and never validated included.
  await chargeSpend(ctx, principal.userId, answer.usage, resolved.provider.metered);
  if (!answer.ok) {
    if (answer.error instanceof StructuredOutputError) {
      // The reply quotes the model's own output, so none of it rides the refusal.
      throw new DomainOperationError(BUDDY_OP_CODES.hatchNoDraft, "the model answered no lock");
    }
    throw answer.error;
  }
  return answer.payload;
}

async function drawCanonical(ctx: BuddyContext, { principal, signal }: DrawBuddyHatchParams): Promise<BuddyHatchRunView> {
  const run = await requireRun(ctx, principal);
  const picture = await ctx.generatePicture({
    caller: principal,
    funder: ownFunderOf(principal),
    mode: "free",
    prompt: canonicalPrompt(run.lock, CANONICAL_KEY),
    n: 1,
    size: "square",
    automationDepth: 0,
    signal,
  });
  const image = picture.images[0];
  if (image === undefined) {
    // Imagery throws on a reply with no decodable image, so an empty answer is a broken generation tail.
    throw new DomainInternalFaultError("imagery answered no picture");
  }
  await writeCanonical(ctx.db, principal.userId, image.assetId);
  return await viewAfter(ctx, principal);
}

async function drawRow(ctx: BuddyContext, { principal, row, signal }: DrawBuddyHatchRowParams): Promise<BuddyHatchRowDraw> {
  const run = await requireApproved(ctx, principal);
  const { character, key } = prepareCanonical(await decodeAsset(ctx, principal, run.canonicalAssetId));
  const { preset, layout } = rowLayout(row);
  const picture = await ctx.editImage({
    caller: principal,
    source: { bytes: await ctx.encodePng(referenceOnKey(character, HATCH_KEYS[key])) },
    instruction: rowPrompt(run.lock, row, layout, key),
    size: preset,
    signal,
  });
  const image = picture.images[0];
  if (image === undefined) {
    throw new DomainInternalFaultError("imagery answered no picture");
  }
  staleUnless(await writeHatchRow(ctx.db, principal.userId, { row, sheetAssetId: image.assetId, canonicalAssetId: run.canonicalAssetId, at: ctx.now() }));
  return { sheetAssetId: image.assetId, problems: rowProblems(row, await decodeAsset(ctx, principal, image.assetId), key) };
}

async function mirrorRow(ctx: BuddyContext, { principal, row }: MirrorBuddyHatchRowParams): Promise<BuddyHatchRunView> {
  const run = await requireApproved(ctx, principal);
  if (!run.symmetric || (run.rows.get(BUDDY_HATCH_MIRRORS[row])?.sheetAssetId ?? null) === null) {
    throw new DomainOperationError(BUDDY_OP_CODES.hatchNoMirror, `the ${row} row cannot be mirrored now`);
  }
  staleUnless(await writeHatchRow(ctx.db, principal.userId, { row, sheetAssetId: null, canonicalAssetId: run.canonicalAssetId, at: ctx.now() }));
  return await viewAfter(ctx, principal);
}

export function createHatchRunVerbs(ctx: BuddyContext): HatchVerbs {
  return {
    hatchRun: async ({ principal }: BuddyHatchParams): Promise<BuddyHatchRunView | null> => {
      requireEnabled(ctx);
      const run = await selectHatchRun(ctx.db, principal.userId);
      return run === undefined ? null : hatchRunView(run);
    },
    draftHatchLock: (params) => draftLock(ctx, params),
    startHatch: async ({ principal, lock, symmetric }: StartBuddyHatchParams): Promise<BuddyHatchRunView> => {
      requireEnabled(ctx);
      await replaceHatchRun(ctx.db, principal.userId, { lock, symmetric, at: ctx.now() });
      return await viewAfter(ctx, principal);
    },
    drawHatchCanonical: (params) => drawCanonical(ctx, params),
    approveHatchCanonical: async ({ principal, canonicalAssetId }: ApproveBuddyHatchParams): Promise<BuddyHatchRunView> => {
      await requireRun(ctx, principal);
      staleUnless(await approveCanonical(ctx.db, principal.userId, canonicalAssetId, ctx.now()));
      return await viewAfter(ctx, principal);
    },
    drawHatchRow: (params) => drawRow(ctx, params),
    mirrorHatchRow: (params) => mirrorRow(ctx, params),
    packHatch: ({ principal }: BuddyHatchParams) => packRun(ctx, principal),
  };
}
