// The db backup naming patterns and retention budget, dependency-free so `#foundation/env` can read them without loading the
// database driver, drizzle and the schema (the plugin-worker-no-db depcruise rule holds that line).

// Retention for `pruneDbBackups`. These are constants, not knobs: every retained backup is a full copy of the
// db, so this cap is the only thing bounding `data/`. Only a boot with a pending migration takes a backup and
// runs the sweep; a no-op boot must never copy the db aside.
export const KEEP_RECENT_BACKUPS = 5;
// On top of the recent budget, the newest backup of each of the last N distinct days: a coarse history that
// survives a day of frequent migrating without unbounded growth. The ceiling is KEEP_RECENT + KEEP_DAILY files.
export const KEEP_DAILY_BACKUPS = 7;

// The pin marker: an empty sibling file `<db>.backup-<stamp>.keep` in the backup dir exempts that backup
// from the retention sweep for good, on top of the recent/daily budget. Create one with a bare `touch`; the
// marker is the whole mechanism. A pin saves the pre-migrate backup of a dev database the next migrating
// boots would otherwise age out.
//
// A marker for a stamp with no base copy pins nothing, and the sweep's patterns never match the marker
// itself, so `pruneDbBackups` never deletes one. An orphaned marker accumulates on purpose: it is a
// zero-byte human intent, and deciding "gone" from a listing taken while another boot may be mid-copy is
// the wrong trade.
const PIN_SUFFIX = ".keep";

// The ONE pair of anchored, regex-escaped name patterns for a db's backups: the copies with their sidecars,
// and the pin markers. Both the retention sweep and the layout migration's enumeration read through these.
export function backupNamePatterns(base: string): { readonly backupRe: RegExp; readonly pinRe: RegExp } {
  const escaped = RegExp.escape(base);
  return {
    backupRe: new RegExp(`^${escaped}\\.backup-(\\d+)(-wal|-shm)?$`, "g"),
    pinRe: new RegExp(`^${escaped}\\.backup-(\\d+)${RegExp.escape(PIN_SUFFIX)}$`, "g"),
  };
}

/** Whether `name` is one of `base`'s backup copies, sidecars or pin markers, by the sweep's own patterns. */
export function isBackupFileName(name: string, base: string): boolean {
  const { backupRe, pinRe } = backupNamePatterns(base);
  return [...name.matchAll(backupRe)].length > 0 || [...name.matchAll(pinRe)].length > 0;
}
