// domain/regex/persistence/portability-write — the four portability factories (contract/portability.ts):
// the card LIFT, the card RE-EMBED, and the backup-bundle export/import pair. Standalone factories (db +

// clock + id minter only) so the import path can be wired at compose without dragging the whole service.
//
// QUERIES-ONLY: every file here reads and
// writes, and the DECISION about what to write lives in `substrate/dedup` (which owns the dedup rule and
// the in-memory index it needs). The shape is read → plan → ONE batch: a lift that half-minted its rows
// before failing to attach them would leave the library with orphan scripts and the card with none.

import type { PortableFile } from "@orb/contracts/portability";
import { REGEX_SCRIPT_SCHEMA_KIND } from "@orb/contracts/portability";
import type { ExportRegexScript, PortableRegexScript, RegexScriptRow } from "@orb/contracts/regex";
import { toRegexScriptCardWire } from "@orb/contracts/regex";
import { characterRegexScripts, characters, globalRegexScripts, presetRegexScripts, regexScripts } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { batchMany } from "@orb/db/query";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import { DomainOperationError } from "@orb/kit/errors";
import type { PresetId, RegexScriptId, UserId } from "@orb/kit/ids";
import { slugifyHandle } from "@orb/kit/slug";
import { and, asc, eq } from "drizzle-orm";
import { buildRegexScriptFile, parseRegexScriptFile, regexScriptFileNotes } from "#domain/regex/codec";
import { portableParseError } from "#primitives/serde/lib";
import type {
  ExportCardScripts,
  ExportPresetScripts,
  ExportRegexScripts,
  ImportCardScripts,
  ImportCardScriptsResult,
  ImportGlobalScripts,
  ImportPresetScripts,
  ImportRegexScript,
  ListPresetScriptKeys,
  PlanPresetScripts,
  RegexScriptRefusal,
} from "#src/ports/regex.ts";
import type { CardLiftPlan, SplitScript } from "../contract/dedup.ts";
import { REGEX_FIND_TOO_COSTLY } from "../contract/errors.ts";
import type { RegexPortabilityContext } from "../contract/portability.ts";
import { findDuplicate, planCardLift, planUploadLift, rowKey, splitScript } from "../substrate/dedup.ts";
import { REGEX_SCRIPT_UNPARSEABLE_OP_CODE } from "../substrate/schemas.ts";
import { ensureCharacterOwned, ensurePresetOwned } from "./ownership.ts";
import { listOwnedPresetAttachments, listOwnedScripts, loadOwnedScript, loadOwnedScriptsByIds, toRow } from "./queries.ts";

/** The write door on a lift (D53): every row the plan would mint has its find pattern's compile measured, and a
 *  refused one is neither minted nor attached. Reused rows are not measured again; they are already stored. */
async function admitPlan(ctx: RegexPortabilityContext, plan: CardLiftPlan): Promise<{ readonly plan: CardLiftPlan; readonly refused: RegexScriptRefusal[] }> {
  const verdicts = await ctx.probeFindCompiles(
    plan.inserts.map(({ behavior }) => ({ findRegex: behavior.findRegex, substituteRegex: behavior.substituteRegex })),
  );
  const refusedIds = new Set<RegexScriptId>();
  const refused: RegexScriptRefusal[] = [];
  for (const [index, row] of plan.inserts.entries()) {
    const verdict = verdicts[index];
    if (verdict !== undefined && !verdict.ok) {
      refusedIds.add(row.id);
      refused.push({ name: row.name, reason: verdict.reason });
    }
  }
  if (refused.length === 0) {
    return { plan, refused };
  }
  return {
    plan: { ...plan, inserts: plan.inserts.filter((row) => !refusedIds.has(row.id)), attachIds: plan.attachIds.filter((id) => !refusedIds.has(id)) },
    refused,
  };
}

// Every room an attached script reaches hears of it, so an open room draws an imported script without a reload. A
// re-import attaches what it already held and fans again, which only refetches.
async function fanAttached(ctx: RegexPortabilityContext, scriptIds: readonly RegexScriptId[]): Promise<void> {
  await Promise.all(scriptIds.map((scriptId) => ctx.fanRegexScriptRooms(scriptId)));
}

/**
 * The card LIFT (the `importLorebook` twin). Reads the owner's library + the carried references THIS owner
 * actually holds, hands both to the pure planner, and writes its verdict in one batch. The attachment order
 * IS the plan's `attachIds` order (index = junction `position`), so a character's execution order is the
 * card's own script order.
 */
export function createImportCardScripts(input: DbAssemblyInput<RegexPortabilityContext>): ImportCardScripts {
  const ctx: RegexPortabilityContext = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId, characterId, scripts, carried }): Promise<ImportCardScriptsResult> => {
    // BOTH SIDES GATED — the same rule `verbs/attachments` has always applied to a hand
    // attach, applied to the bulk one. The SCRIPT side is the owner-scoped read below: a carried id naming a
    // row this owner does not have simply does not come back, so the reference channel can never launder a
    // foreign script onto this character. The TARGET side is this gate: the junction insert used to take
    // `characterId` unverified, and while every live caller passes an already-owned id, a persistence
    // factory's own signature is the boundary the next wiring inherits (constitution §2).
    await ensureCharacterOwned(ctx.db, ownerId, characterId);
    const [carriedRows, existing] = await Promise.all([loadOwnedScriptsByIds(ctx.db, ownerId, carried), listOwnedScripts(ctx.db, ownerId)]);

    const { plan, refused } = await admitPlan(
      ctx,
      planCardLift({
        existing: existing.map(toRow),
        carriedIds: carriedRows.map((r) => r.id),
        scripts,
        mintId: ctx.newScriptId,
      }),
    );

    const at = ctx.now();
    const stmts: BatchStmt[] = [
      ...plan.inserts.map((row) =>
        ctx.db.insert(regexScripts).values({ id: row.id, ownerId, name: row.name, enabled: row.enabled, behavior: row.behavior, createdAt: at, updatedAt: at }),
      ),
      ...plan.attachIds.map((regexScriptId, position) =>
        ctx.db.insert(characterRegexScripts).values({ characterId, regexScriptId, position }).onConflictDoNothing(),
      ),
    ];
    if (stmts.length > 0) {
      await ctx.db.batch(batchMany(stmts));
    }
    await fanAttached(ctx, plan.attachIds);
    return { created: plan.inserts.length, reused: plan.reused, refused };
  };
}

/**
 * The PRESET lift (the card lift's twin — ST preset-scoped scripts → library rows + `preset_regex_scripts`).
 * Same read → plan → ONE batch shape and the same shared planner; the ST preset wire has no carried-reference
 * channel, so `carriedIds` is always empty and every candidate content-dedups against the owner's library.
 * Junction `position` is the plan's attach order — the preset's execution order is the file's script order.
 */
export function createImportPresetScripts(input: DbAssemblyInput<RegexPortabilityContext>): ImportPresetScripts {
  const ctx: RegexPortabilityContext = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId, presetId, scripts }): Promise<ImportCardScriptsResult> => {
    // The TARGET gate, as in the card lift above. `ensurePresetOwned` also makes the SYSTEM
    // preset (nullable ownerId) un-attachable, which is correct — it is read-only by construction.
    await ensurePresetOwned(ctx.db, ownerId, presetId);
    const existing = await listOwnedScripts(ctx.db, ownerId);
    const { plan, refused } = await admitPlan(ctx, planCardLift({ existing: existing.map(toRow), carriedIds: [], scripts, mintId: ctx.newScriptId }));

    const at = ctx.now();
    const stmts: BatchStmt[] = [
      ...plan.inserts.map((row) =>
        ctx.db.insert(regexScripts).values({ id: row.id, ownerId, name: row.name, enabled: row.enabled, behavior: row.behavior, createdAt: at, updatedAt: at }),
      ),
      ...plan.attachIds.map((regexScriptId, position) => ctx.db.insert(presetRegexScripts).values({ presetId, regexScriptId, position }).onConflictDoNothing()),
    ];
    if (stmts.length > 0) {
      await ctx.db.batch(batchMany(stmts));
    }
    await fanAttached(ctx, plan.attachIds);
    return { created: plan.inserts.length, reused: plan.reused, refused };
  };
}

/** The preset lifts' dry run: the library read {@link createImportPresetScripts} plans against, the write door's
 *  compile check it admits a new row through, and the run's own order, so an equal script of an earlier preset reads
 *  as minted by the upload. Every script is measured, so a refusal is known whichever entry would mint it. */
export function createPlanPresetScripts(input: DbAssemblyInput<Pick<RegexPortabilityContext, "db" | "probeFindCompiles">>): PlanPresetScripts {
  const ctx: Pick<RegexPortabilityContext, "db" | "probeFindCompiles"> = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId, presets }) => {
    const verdicts = await ctx.probeFindCompiles(presets.flat().map(({ findRegex, substituteRegex }) => ({ findRegex, substituteRegex })));
    let at = 0;
    const refusals = presets.map((scripts) =>
      scripts.map(() => {
        const verdict = verdicts[at];
        at += 1;
        return verdict === undefined || verdict.ok ? null : verdict.reason;
      }),
    );
    return planUploadLift((await listOwnedScripts(ctx.db, ownerId)).map(toRow), presets, refusals);
  };
}

/** The owner's presets' attached scripts as content keys, in each preset's run order, for a preset import's identity. */
export function createListPresetScriptKeys(input: DbAssemblyInput<Pick<RegexPortabilityContext, "db">>): ListPresetScriptKeys {
  const db = databaseForOwner(input.db);
  return async ({ ownerId }) => {
    const keys = new Map<PresetId, string[]>();
    for (const { presetId, script } of await listOwnedPresetAttachments(db, ownerId)) {
      keys.set(presetId, [...(keys.get(presetId) ?? []), rowKey(toRow(script))]);
    }
    return keys;
  };
}

/** The owner's presets' attached scripts on the card wire, in each preset's run order, for a preset export. */
export function createExportPresetScripts(input: DbAssemblyInput<Pick<RegexPortabilityContext, "db">>): ExportPresetScripts {
  const db = databaseForOwner(input.db);
  return async ({ ownerId }) => {
    const scripts = new Map<PresetId, ReturnType<typeof toRegexScriptCardWire>[]>();
    for (const { presetId, script } of await listOwnedPresetAttachments(db, ownerId)) {
      const { updatedAt: _updatedAt, ...card } = toRow(script);
      scripts.set(presetId, [...(scripts.get(presetId) ?? []), toRegexScriptCardWire(card)]);
    }
    return scripts;
  };
}

/**
 * The GLOBAL lift — ST's `extension_settings.regex` ("run on every chat") onto the library + the
 * `global_regex_scripts` attachment (the PK-is-the-script junction, so attach order carries no position).
 * Re-running the same profile import re-asserts the attachments and mints nothing (the shared dedup rule).
 */
export function createImportGlobalScripts(input: DbAssemblyInput<RegexPortabilityContext>): ImportGlobalScripts {
  const ctx: RegexPortabilityContext = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId, scripts }): Promise<ImportCardScriptsResult> => {
    const existing = await listOwnedScripts(ctx.db, ownerId);
    const { plan, refused } = await admitPlan(ctx, planCardLift({ existing: existing.map(toRow), carriedIds: [], scripts, mintId: ctx.newScriptId }));

    const at = ctx.now();
    const stmts: BatchStmt[] = [
      ...plan.inserts.map((row) =>
        ctx.db.insert(regexScripts).values({ id: row.id, ownerId, name: row.name, enabled: row.enabled, behavior: row.behavior, createdAt: at, updatedAt: at }),
      ),
      ...plan.attachIds.map((regexScriptId) => ctx.db.insert(globalRegexScripts).values({ regexScriptId }).onConflictDoNothing()),
    ];
    if (stmts.length > 0) {
      await ctx.db.batch(batchMany(stmts));
    }
    await fanAttached(ctx, plan.attachIds);
    return { created: plan.inserts.length, reused: plan.reused, refused };
  };
}

/** The card RE-EMBED: the character's attached rows, in junction order, projected onto the ST card wire +
 *  the reference list the same-install re-import re-links by.
 *
 *  BOTH SIDES SCOPED: the SCRIPT rows were already filtered by `regexScripts.ownerId`, but
 *  `characterId` itself was unconstrained, so the read answered "which of MY scripts hang off THAT card" for
 *  any card id. The `characters` join makes the card the caller's own; a foreign/absent id returns `[]`,
 *  which is the same answer an owned card with no attachments gives (no existence oracle). */
export function createExportCardScripts(input: DbAssemblyInput<Pick<RegexPortabilityContext, "db">>): ExportCardScripts {
  const ctx: Pick<RegexPortabilityContext, "db"> = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId, characterId }) => {
    const rows = await ctx.db
      .select({ script: regexScripts })
      .from(characterRegexScripts)
      .innerJoin(regexScripts, eq(characterRegexScripts.regexScriptId, regexScripts.id))
      .innerJoin(characters, eq(characters.id, characterRegexScripts.characterId))
      .where(and(eq(characterRegexScripts.characterId, characterId), eq(characters.ownerId, ownerId), eq(regexScripts.ownerId, ownerId)))
      .orderBy(asc(characterRegexScripts.position), asc(regexScripts.createdAt));
    const scripts = rows.map((r) => toRow(r.script));
    return { scripts, carried: scripts.map((s) => s.id) };
  };
}

/** ONE row → its portable file. THE single projection both export halves run through (REGX2): the bundle
 *  streams it per owned script, the single-entity door calls it once, so a shared script and a restored one
 *  can never diverge — which is the property D121-D's thin-arm clause exists to hold. */
function toPortableFile(row: RegexScriptRow, isGlobal: boolean): PortableFile {
  const { id, name, enabled, ...behavior } = row;
  const payload: PortableRegexScript = { name, enabled, ...behavior, global: isGlobal };
  return { filename: `${slugifyHandle(name)}-${id}.json`, bytes: buildRegexScriptFile(payload) };
}

/** The owner's GLOBAL attachment ids. Owner-scoped through the join (never a bare table scan of a junction
 *  the caller doesn't own) — `global_regex_scripts` carries no owner column of its own. A plain array, not a
 *  Set: `persistence/` is queries-only, and a library-sized `includes` is not the reason to mint in-memory
 *  state here. */
async function ownedGlobalIds(ctx: Pick<RegexPortabilityContext, "db">, ownerId: UserId): Promise<readonly string[]> {
  const rows = await ctx.db
    .select({ id: globalRegexScripts.regexScriptId })
    .from(globalRegexScripts)
    .innerJoin(regexScripts, eq(globalRegexScripts.regexScriptId, regexScripts.id))
    .where(eq(regexScripts.ownerId, ownerId));
  return rows.map((r) => r.id);
}

/** The backup-bundle EXPORT half — one `regex/<slug>-<id>.json` per owned script. The GLOBAL attachment
 *  rides in the file (it is a property of the script); the other three scopes point at rows the bundle can't
 *  guarantee and are therefore not carried. */
export function createExportRegexScripts(input: DbAssemblyInput<Pick<RegexPortabilityContext, "db">>): ExportRegexScripts {
  const ctx: Pick<RegexPortabilityContext, "db"> = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId }): Promise<readonly PortableFile[]> => {
    const records = await listOwnedScripts(ctx.db, ownerId);
    const globalIds = await ownedGlobalIds(ctx, ownerId);
    return records.map((record): PortableFile => {
      const row = toRow(record);
      return toPortableFile(row, globalIds.includes(row.id));
    });
  };
}

/** The SINGLE-ENTITY export door (REGX2 · D121-D `kebab=Export`) — the same projection, one row. Owner-gated
 *  by `loadOwnedScript`; a foreign/absent id answers `null` (leak-free: "not yours" and "doesn't exist" are
 *  one answer, the `exportBook` posture). */
export function createExportRegexScript(input: DbAssemblyInput<Pick<RegexPortabilityContext, "db">>): ExportRegexScript {
  const ctx: Pick<RegexPortabilityContext, "db"> = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId, scriptId }): Promise<PortableFile | null> => {
    const record = await loadOwnedScript(ctx.db, ownerId, scriptId);
    if (record === undefined) {
      return null;
    }
    const globalIds = await ownedGlobalIds(ctx, ownerId);
    const row = toRow(record);
    return toPortableFile(row, globalIds.includes(row.id));
  };
}

// The write door for one file's new row: a refused find pattern ends the import by name, before anything is written.
async function requireImportAdmitted(ctx: RegexPortabilityContext, candidate: SplitScript): Promise<void> {
  const [verdict] = await ctx.probeFindCompiles([{ findRegex: candidate.behavior.findRegex, substituteRegex: candidate.behavior.substituteRegex }]);
  if (verdict !== undefined && !verdict.ok) {
    throw new DomainOperationError(REGEX_FIND_TOO_COSTLY, `script ${JSON.stringify(candidate.name)} not imported: ${verdict.reason}`);
  }
}

/** The backup-bundle IMPORT half — one file, dedup-gated by the shared rule. Re-importing the same bundle
 *  twice writes nothing the second time; a file whose script is already in the library only (re)asserts its
 *  GLOBAL attachment. */
export function createImportRegexScript(input: DbAssemblyInput<RegexPortabilityContext>): ImportRegexScript {
  const ctx: RegexPortabilityContext = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId, bytes }) => {
    const parsed = parseRegexScriptFile(bytes);
    if (!parsed.ok) {
      throw new DomainOperationError(REGEX_SCRIPT_UNPARSEABLE_OP_CODE, portableParseError(REGEX_SCRIPT_SCHEMA_KIND, parsed.reason));
    }
    const payload = parsed.value;
    const candidate = splitScript(payload);
    const existing = await listOwnedScripts(ctx.db, ownerId);
    const match = findDuplicate(existing.map(toRow), candidate);
    const at = ctx.now();
    if (match === null) {
      await requireImportAdmitted(ctx, candidate);
    }
    const id = match ?? ctx.newScriptId();
    const stmts: BatchStmt[] =
      match === null
        ? [
            ctx.db
              .insert(regexScripts)
              .values({ id, ownerId, name: candidate.name, enabled: candidate.enabled, behavior: candidate.behavior, createdAt: at, updatedAt: at }),
          ]
        : [];
    if (payload.global) {
      stmts.push(ctx.db.insert(globalRegexScripts).values({ regexScriptId: id }).onConflictDoNothing());
    }
    if (stmts.length > 0) {
      await ctx.db.batch(batchMany(stmts));
    }
    if (payload.global) {
      await ctx.fanRegexScriptRooms(id);
    }
    return { created: match === null, notes: regexScriptFileNotes(bytes, payload) };
  };
}
