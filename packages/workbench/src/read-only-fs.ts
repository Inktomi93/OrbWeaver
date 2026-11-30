// A just-bash filesystem that serves an InMemoryFs's reads and refuses every write. just-bash ships read-only mode only
// for OverlayFs, which reads the host disk, so the read-only mounts wrap an in-memory one instead.
import type { IFileSystem, InMemoryFs } from "just-bash";
import { WorkbenchFsError } from "./fs-error.ts";

function readOnly(operation: string, path: string): Promise<never> {
  return Promise.reject(new WorkbenchFsError("EROFS", `read-only file system, ${operation} '${path}'`));
}

/** Wrap `inner` so a script can read it and write nothing to it. */
export function readOnlyFs(inner: InMemoryFs): IFileSystem {
  return {
    readFile: (path, options) => inner.readFile(path, options),
    readFileBytes: (path) => inner.readFileBytes(path),
    readFileBuffer: (path) => inner.readFileBuffer(path),
    exists: (path) => inner.exists(path),
    stat: (path) => inner.stat(path),
    lstat: (path) => inner.lstat(path),
    readdir: (path) => inner.readdir(path),
    readdirWithFileTypes: (path) => inner.readdirWithFileTypes(path),
    readlink: (path) => inner.readlink(path),
    realpath: (path) => inner.realpath(path),
    resolvePath: (base, path) => inner.resolvePath(base, path),
    getAllPaths: () => inner.getAllPaths(),
    writeFile: (path) => readOnly("write", path),
    appendFile: (path) => readOnly("append", path),
    mkdir: (path) => readOnly("mkdir", path),
    createExclusive: (path) => readOnly("create", path),
    rm: (path) => readOnly("rm", path),
    cp: (_source, destination) => readOnly("cp", destination),
    mv: (source) => readOnly("mv", source),
    chmod: (path) => readOnly("chmod", path),
    symlink: (_target, linkPath) => readOnly("symlink", linkPath),
    link: (_existing, newPath) => readOnly("link", newPath),
    utimes: (path) => readOnly("utimes", path),
  };
}
