// Where a database URL's file lives, dependency-free so a caller that only resolves the path (snap's stage copy, the
// env parse) never loads the driver, drizzle and the schema. A database URL is a `file:` URL or `:memory:`.
import { fileURLToPath } from "node:url";

const FILE_SCHEME = "file:";

/** The in-memory database's URL, which is also the path `node:sqlite` opens for it. */
const MEMORY_DATABASE_URL = ":memory:";

/** The file path of a `file:` URL, retaining bare cwd-relative paths; undefined for any other URL. */
export function localPath(url: string): string | undefined {
  if (!url.startsWith(FILE_SCHEME)) {
    return;
  }
  // Node roots bare file URLs; a bare form keeps its relative path and percent-decodes only the URI pathname.
  if (!url.startsWith(`${FILE_SCHEME}//`)) {
    const pathname = url.slice(FILE_SCHEME.length).split(/[?#]/u, 1)[0] ?? "";
    return decodeURIComponent(pathname);
  }
  return fileURLToPath(url); // file://host-form
}

/** The path `node:sqlite` opens for a database URL; undefined for a URL that names no local database. */
export function databasePath(url: string): string | undefined {
  return url === MEMORY_DATABASE_URL ? url : localPath(url);
}
