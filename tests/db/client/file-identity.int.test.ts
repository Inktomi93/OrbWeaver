import { existsSync, statSync, utimesSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { cwd } from "node:process";
import { pathToFileURL } from "node:url";
import {
  backupBeforeMigrate,
  buddyDatabaseUrl,
  closeBuddyDb,
  closeDb,
  createBuddyDb,
  createDb,
  detachWal,
  listBackupFiles,
  localPath,
  preCloseHousekeeping,
  pruneDbBackups,
} from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { sql } from "drizzle-orm";

const VERSION = 1013;
const FILE_FORMS = ["absolute", "relative", "authority", "localhost", "raw-space", "query"] as const;

for (const form of FILE_FORMS) {
  test(`native file identity, inspection, backup and shutdown: ${form}`, async ({ importStagingDir }) => {
    const path = join(importStagingDir, form === "raw-space" ? "ordinary space" : "literal%20 space", "probe.db");
    const authority = pathToFileURL(path).href;
    const bareAbsolute = authority.replace("file://", "file:");
    const relativePath = relative(cwd(), path);
    const urls = {
      absolute: bareAbsolute,
      relative: `file:${relativePath.split("/").map(encodeURIComponent).join("/")}`,
      authority,
      localhost: authority.replace("file:///", "file://localhost/"),
      "raw-space": `file:${path}`,
      query: `${bareAbsolute}?tls=0`,
    } satisfies Record<(typeof FILE_FORMS)[number], string>;
    const url = urls[form];
    const expectedPath = form === "relative" ? relativePath : path;
    const db = await createDb(url);
    try {
      await db.run(sql.raw(`PRAGMA user_version = ${VERSION}`));
      expect(localPath(url)).toBe(expectedPath);
      expect(await db.get(sql`PRAGMA database_list`)).toMatchObject({ file: path });
      expect(existsSync(path)).toBe(true);
      const backups = join(importStagingDir, "backup%20 space");
      const backup = await backupBeforeMigrate(db, url, backups);
      expect(backup).toBeDefined();
      if (backup === undefined) {
        throw new Error("file backup missing");
      }
      expect(backup.startsWith(backups)).toBe(true);
      const snapshot = await createDb(pathToFileURL(backup).href);
      try {
        expect(await snapshot.get(sql`PRAGMA user_version`)).toEqual({ ["user_version"]: VERSION });
      } finally {
        closeDb(snapshot);
      }
      utimesSync(backup, 1, 1);
      expect(await backupBeforeMigrate(db, url, backups)).toBe(backup);
      expect(statSync(backup).mtimeMs).toBe(1000);
      expect(pruneDbBackups(url, backups)).toEqual([]);
      expect(await detachWal(db)).toEqual({ sole: true });
    } finally {
      await preCloseHousekeeping(db);
    }
    expect(existsSync(`${path}-wal`)).toBe(false);
    const reopened = await createDb(url);
    try {
      expect(await reopened.get(sql`PRAGMA user_version`)).toEqual({ ["user_version"]: VERSION });
    } finally {
      closeDb(reopened);
    }
    // The buddy database opens beside the main file in every form, and its backups never join the main file's set.
    const buddyUrl = buddyDatabaseUrl(url);
    const buddyPath = join(dirname(path), "probe-buddy.db");
    expect(localPath(buddyUrl)).toBe(form === "relative" ? relative(cwd(), buddyPath) : buddyPath);
    const buddy = await createBuddyDb(buddyUrl);
    try {
      expect(await buddy.get(sql`PRAGMA database_list`)).toMatchObject({ file: buddyPath });
      const backups = join(importStagingDir, "buddy-backups");
      expect(await backupBeforeMigrate(buddy, buddyUrl, backups)).toBeDefined();
      expect(listBackupFiles(backups, "probe.db")).toEqual([]);
      expect(listBackupFiles(backups, "probe-buddy.db")).toHaveLength(1);
    } finally {
      closeBuddyDb(buddy);
    }
  });
}

test("the buddy database URL keeps the main URL's directory, query and fragment on every platform's spelling", () => {
  expect(buddyDatabaseUrl("file:C:\\data\\db\\orbweaver.db?mode=rwc")).toBe("file:C:\\data\\db\\orbweaver-buddy.db?mode=rwc");
  expect(buddyDatabaseUrl("file:///C:/Users/me/orbweaver.db")).toBe("file:///C:/Users/me/orbweaver-buddy.db");
  expect(buddyDatabaseUrl("file:./data/db/orbweaver.db#main")).toBe("file:./data/db/orbweaver-buddy.db#main");
  expect(buddyDatabaseUrl("file:/Users/me/Library/orb")).toBe("file:/Users/me/Library/orb-buddy");
  expect(buddyDatabaseUrl(":memory:")).toBe(":memory:");
  expect(() => buddyDatabaseUrl("https://example.invalid/db")).toThrow(/beside a file: database or :memory:/u);
});

test("bare relative paths retain their cwd-relative spelling", () => {
  expect(localPath("file:./data/a%20b.db")).toBe("./data/a b.db");
  expect(localPath("file:../data/a%2520b.db")).toBe("../data/a%20b.db");
  expect(localPath("file:relative.db")).toBe("relative.db");
});

test("memory and remote URLs have no filesystem lifecycle, and a URL naming no local file does not open", async ({ importStagingDir }) => {
  for (const url of [":memory:", "libsql://example.invalid/db", "https://example.invalid/db"]) {
    expect(localPath(url)).toBeUndefined();
    expect(pruneDbBackups(url, importStagingDir)).toEqual([]);
  }
  // A file: URL that names no local file: an empty path, a query-only path, a remote host, a malformed escape.
  const fileUrlsNamingNoFile = ["file:", "file:?mode=memory", "file://example.invalid/orb.db", "file:bad%ZZ.db"];
  for (const url of fileUrlsNamingNoFile) {
    expect(localPath(url), url).toBeUndefined();
  }
  for (const url of ["libsql://example.invalid/db", "https://example.invalid/db", "relative.db", ...fileUrlsNamingNoFile]) {
    await expect(createDb(url)).rejects.toThrow(/file: URL or :memory:/u);
  }
  const db = await createDb(":memory:");
  try {
    expect(await db.get(sql`PRAGMA journal_mode`)).toEqual({ ["journal_mode"]: "memory" });
    expect(await backupBeforeMigrate(db, ":memory:", importStagingDir)).toBeUndefined();
  } finally {
    await preCloseHousekeeping(db);
  }
});
