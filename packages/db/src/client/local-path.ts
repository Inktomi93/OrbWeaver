// Where a database URL's file lives, dependency-free so a caller that only resolves the path (snap's stage copy, the
// env parse) never loads the driver, drizzle and the schema. A database URL is a `file:` URL or `:memory:`.
import { win32 } from "node:path";
import { fileURLToPath } from "node:url";

const FILE_SCHEME = "file:";

/** The in-memory database's URL, which is also the path `node:sqlite` opens for it. */
const MEMORY_DATABASE_URL = ":memory:";

/** The file path of a `file:` URL, retaining bare cwd-relative paths; undefined for any other URL and for a `file:`
 *  URL that names no file.
 *  @remarks A `file:` URL with an empty path (`file:`, `file:?mode=memory`) names no file, and SQLite would open a
 *  throwaway database for it. A malformed percent escape or a remote host names no local file either; both answer
 *  undefined rather than throw, so the env parse refuses them with its own message and never echoes the value. */
export function localPath(url: string): string | undefined {
  if (!url.startsWith(FILE_SCHEME)) {
    return;
  }
  const path = filePath(url);
  return path === "" ? undefined : path;
}

// Node roots bare file URLs; a bare form keeps its relative path and percent-decodes only the URI pathname.
function filePath(url: string): string | undefined {
  try {
    if (!url.startsWith(`${FILE_SCHEME}//`)) {
      return decodeURIComponent(url.slice(FILE_SCHEME.length).split(/[?#]/u, 1)[0] ?? "");
    }
    return fileURLToPath(url); // file://host-form
  } catch (error) {
    // URIError: a malformed percent escape. TypeError: an unparsable URL, a remote host or an encoded separator.
    if (error instanceof URIError || error instanceof TypeError) {
      return;
    }
    throw error;
  }
}

const BUDDY_FILE_SUFFIX = "-buddy";

/**
 * The buddy database's URL beside the main one: `orbweaver.db` becomes `orbweaver-buddy.db` in the same directory, with
 * the main URL's query and fragment kept. `:memory:` stays `:memory:`, a second in-memory database.
 * @remarks `win32.basename` splits on both separators, so a Windows path in a bare `file:` URL derives the same way.
 * The name differs from the main file's, so the two backup sets never match each other's retention patterns.
 * @throws Error for a URL that names no local database; the env parse refuses that main URL first.
 */
export function buddyDatabaseUrl(url: string): string {
  if (url === MEMORY_DATABASE_URL) {
    return url;
  }
  if (localPath(url) === undefined) {
    throw new Error("@orb/db: the buddy database sits beside a file: database or :memory:");
  }
  const suffixAt = url.search(/[?#]/u);
  const location = suffixAt === -1 ? url : url.slice(0, suffixAt);
  const suffix = suffixAt === -1 ? "" : url.slice(suffixAt);
  const base = win32.basename(location);
  const extension = win32.extname(base);
  const stem = base.slice(0, base.length - extension.length);
  return `${location.slice(0, location.length - base.length)}${stem}${BUDDY_FILE_SUFFIX}${extension}${suffix}`;
}

/** The path `node:sqlite` opens for a database URL; undefined for a URL that names no local database. */
export function databasePath(url: string): string | undefined {
  return url === MEMORY_DATABASE_URL ? url : localPath(url);
}
