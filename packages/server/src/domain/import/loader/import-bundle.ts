import { IMPORT_BACKUP_NEWER, IMPORT_BACKUP_UNREADABLE, IMPORT_STORAGE_FAILED } from "@orb/contracts/import";
import type { PortabilityRegistry, PortableEntity, PortableImportOutcome, PortableKind, PortableSettingsRestoreOutcome } from "@orb/contracts/portability";
import { PORTABLE_BACKUP_FORMAT_FILE, PORTABLE_EXPORT_REPORT_FILE, PORTABLE_IMPORT_ORDER } from "@orb/contracts/portability";
import { isDatabaseFailure } from "@orb/db/query";
import { DomainOperationError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";
import type { StagedArchive, StagedEntry } from "#infra/storage";
import type { BundleImportDeps, BundleImportFileOutcome, BundleImportReport, StagedBundleImportDeps } from "../contract/bundle.ts";
import { backupFormatVerdict } from "../substrate/index.ts";

/** The leading directory of an archive path, including the trailing slash, or null for a top-level file. */
function leadingDir(path: string): string | null {
  const slash = path.indexOf("/");
  return slash === -1 ? null : path.slice(0, slash + 1);
}

/** One staged file routed to an entity: its dir-relative name + a lazy reader over the staging disk. */
interface StagedFile {
  readonly filename: string;
  readonly read: StagedEntry["read"];
}

/** Group the staged entries by their leading directory. Files with no directory are unroutable skips. */
function groupByDir(staged: StagedArchive): {
  readonly byDir: Map<string, StagedFile[]>;
  readonly unrouted: string[];
} {
  const byDir = new Map<string, StagedFile[]>();
  const unrouted: string[] = [];
  for (const entry of staged.entries) {
    const dir = leadingDir(entry.path);
    // The export's own report and format file hold no data, so neither is imported nor counted as a skip.
    if (entry.path === PORTABLE_EXPORT_REPORT_FILE || entry.path === PORTABLE_BACKUP_FORMAT_FILE) {
      continue;
    }
    if (dir === null) {
      unrouted.push(entry.path);
      continue;
    }
    const bucket = byDir.get(dir) ?? [];
    bucket.push({ filename: entry.path.slice(dir.length), read: entry.read });
    byDir.set(dir, bucket);
  }
  return { byDir, unrouted };
}

/** The unreached files of one entity, as `notAttempted` outcomes — the abort's honest tail. */
function notAttemptedFrom(entity: PortableEntity, files: readonly StagedFile[]): BundleImportFileOutcome[] {
  return files.map((staged) => ({
    kind: entity.kind,
    path: `${entity.dir}${staged.filename}`,
    ok: false,
    error: "not imported — the bundle import was aborted before this file",
    notAttempted: true as const,
  }));
}

/** One descriptor answer as the report's file outcome. The two lists are forwarded only when the descriptor
 *  said something: an empty list on every clean file would bury the one file that has a note. */
function fileOutcome(entity: PortableEntity, path: string, result: PortableImportOutcome | PortableSettingsRestoreOutcome): BundleImportFileOutcome {
  if (!result.ok) {
    return { kind: entity.kind, path, ok: false, error: result.error };
  }
  return {
    kind: entity.kind,
    path,
    ok: true,
    ...(result.created !== undefined ? { created: result.created } : {}),
    ...(result.notes !== undefined && result.notes.length > 0 ? { notes: result.notes } : {}),
    ...("settingNotes" in result && result.settingNotes.length > 0 ? { settingNotes: result.settingNotes } : {}),
    ...(result.memoryChatIds !== undefined && result.memoryChatIds.length > 0 ? { memoryChatIds: result.memoryChatIds } : {}),
  };
}

/** What a failed file's outcome says. A database failure is logged here with its own words and reported as its code,
 *  which the client words; any other failure is its own message. */
function fileFailure(err: unknown, at: { readonly logger: Logger; readonly ownerId: UserId; readonly path: string }): string {
  if (isDatabaseFailure(err)) {
    getLog(at.logger).error({ err, ownerId: at.ownerId, path: at.path }, "bundle import: the library database failed a file; the run goes on");
    return IMPORT_STORAGE_FAILED;
  }
  return err instanceof Error ? err.message : String(err);
}

/** The run-wide inputs every entity's import shares. */
interface ImportScope {
  readonly ownerId: UserId;
  readonly signal: AbortSignal;
  readonly logger: Logger;
}

/** Refuse, before any file is written, a backup whose format file this build cannot restore: the verdict the zip and
 *  folder doors give, so a bundle posted straight to the bundle route is held to it too. A bundle with no format file is
 *  one written before backups carried it, and restores. */
async function requireRestorableFormat(staged: StagedArchive): Promise<void> {
  const format = staged.entries.find((entry) => entry.path === PORTABLE_BACKUP_FORMAT_FILE);
  if (format === undefined) {
    return;
  }
  const verdict = backupFormatVerdict(new TextDecoder().decode(await format.read()));
  if (verdict.kind === "newer") {
    throw new DomainOperationError(IMPORT_BACKUP_NEWER, IMPORT_BACKUP_NEWER);
  }
  if (verdict.kind === "unreadable") {
    throw new DomainOperationError(IMPORT_BACKUP_UNREADABLE, IMPORT_BACKUP_UNREADABLE);
  }
}

/** Import every file routed to one entity, isolating per-file failures into outcomes. */
async function importEntity(entity: PortableEntity, files: readonly StagedFile[], scope: ImportScope): Promise<BundleImportFileOutcome[]> {
  const { ownerId, signal, logger } = scope;
  const outcomes: BundleImportFileOutcome[] = [];
  for (const [i, staged] of files.entries()) {
    if (signal.aborted) {
      // Everything from HERE on is unreached, not skipped-by-routing and not failed. Naming it is what keeps
      // a cancelled bundle from reporting the same shape as a complete one.
      outcomes.push(...notAttemptedFrom(entity, files.slice(i)));
      break;
    }
    const path = `${entity.dir}${staged.filename}`;
    // Outside the per-file isolation: a staged file that fails its custody check fails the whole run.
    const bytes = await staged.read();
    // the catch pushes an `ok: false` outcome with the message onto
    // `outcomes`, which `importEntity` returns; `tally` counts it as `failed` in the `BundleImportReport`.
    // Ends if `outcomes` stops being returned or `tally` stops counting it.
    try {
      outcomes.push(fileOutcome(entity, path, await entity.importFile(ownerId, { filename: staged.filename, bytes })));
    } catch (err) {
      outcomes.push({ kind: entity.kind, path, ok: false, error: fileFailure(err, { logger, ownerId, path }) });
    }
  }
  return outcomes;
}

/** Import every registered entity in the fixed dependency order. A kind with no registered descriptor, or
 *  no files in the bundle, is simply absent from the pass. */
async function importInDepOrder(
  registry: PortabilityRegistry,
  byDir: ReadonlyMap<string, readonly StagedFile[]>,
  scope: ImportScope,
): Promise<BundleImportFileOutcome[]> {
  const byKind = new Map<PortableKind, PortableEntity>();
  for (const entity of registry) {
    byKind.set(entity.kind, entity);
  }
  const outcomes: BundleImportFileOutcome[] = [];
  for (const kind of PORTABLE_IMPORT_ORDER) {
    const entity = byKind.get(kind);
    const files = entity === undefined ? undefined : byDir.get(entity.dir);
    if (entity === undefined || files === undefined || files.length === 0) {
      continue;
    }
    if (scope.signal.aborted) {
      // A WHOLE wave the abort landed before: every one of its files is named, not dropped.
      outcomes.push(...notAttemptedFrom(entity, files));
      continue;
    }
    outcomes.push(...(await importEntity(entity, files, scope)));
  }
  return outcomes;
}

/** Record every file that matched no registered entity as a skip. */
function collectSkips(
  registry: PortabilityRegistry,
  byDir: ReadonlyMap<string, readonly StagedFile[]>,
  unrouted: readonly string[],
): BundleImportFileOutcome[] {
  const registeredDirs = new Set(registry.map((e) => e.dir));
  const outcomes: BundleImportFileOutcome[] = [];
  for (const [dir, files] of byDir) {
    if (registeredDirs.has(dir)) {
      continue;
    }
    for (const file of files) {
      outcomes.push({
        kind: null,
        path: `${dir}${file.filename}`,
        ok: false,
        error: `no registered entity for directory "${dir}"`,
      });
    }
  }
  for (const path of unrouted) {
    outcomes.push({ kind: null, path, ok: false, error: "file is not under any entity directory" });
  }
  return outcomes;
}

function tally(outcomes: readonly BundleImportFileOutcome[]): Omit<BundleImportReport, "outcomes"> {
  let imported = 0;
  let inLibrary = 0;
  let skipped = 0;
  let failed = 0;
  for (const outcome of outcomes) {
    // A descriptor that reports no `created` always writes, so only an explicit false is a held file.
    if (outcome.ok && outcome.created === false) {
      inLibrary++;
    } else if (outcome.ok) {
      imported++;
      // A file nobody routed, and a file the abort never reached, are both SKIPS — neither was attempted, so
      // neither is a failure the operator should chase.
    } else if (outcome.kind === null || outcome.notAttempted === true) {
      skipped++;
    } else {
      failed++;
    }
  }
  return { imported, inLibrary, skipped, failed };
}

/**
 * Import an already-staged tree: route each entry to its owning entity by leading dir and import in
 * dependency order, then dispose the staging dir. The seam BOTH sources funnel through — an extracted zip
 * (`runBundleImport`) and an uploaded folder (`stageDirectory`) — so the entity routing lives in one place.
 */
export async function importStagedArchive(deps: StagedBundleImportDeps): Promise<BundleImportReport> {
  const { registry, ownerId, staged, signal, logger } = deps;
  try {
    await requireRestorableFormat(staged);
    const { byDir, unrouted } = groupByDir(staged);
    const outcomes = [...(await importInDepOrder(registry, byDir, { ownerId, signal, logger })), ...collectSkips(registry, byDir, unrouted)];
    return { outcomes, ...tally(outcomes) };
  } finally {
    await staged.dispose();
  }
}

/**
 * Extract an untrusted bundle and import each file to its owning entity in dependency order. Returns the
 * per-file report (imported / deduped vs skipped vs failed). Rejects (from the injected extractor) with a
 * `ZipRejectedError` if the archive itself is hostile — nothing is imported in that case.
 */
export async function runBundleImport(deps: BundleImportDeps): Promise<BundleImportReport> {
  const { registry, ownerId, archive, extractOptions, signal, logger } = deps;
  const staged = await deps.extractArchive(archive, extractOptions);
  return await importStagedArchive({
    registry,
    ownerId,
    staged,
    signal,
    logger,
  });
}
