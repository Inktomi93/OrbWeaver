// The /work filesystem: an InMemoryFs that refuses, where the write happens, every entry the host would refuse at the
// end of the run. A script then meets a named error instead of losing the whole run to a crash, and a returned file
// that breaks the rules can only be a forged message.
import type { CpOptions, IFileSystem, InMemoryFs } from "just-bash";
import { WorkbenchFsError } from "./fs-error.ts";
import { WORK_FILES_MAX } from "./limits.ts";
import { workspacePath } from "./paths.ts";

function refused(path: string, reason: string): Error {
  return new WorkbenchFsError("EINVAL", `${reason}, '${path}'`);
}

function under(paths: readonly string[], root: string): string[] {
  return paths.filter((path) => path === root || path.startsWith(`${root}/`));
}

/** Wrap `inner`, the /work InMemoryFs, so a write that breaks the workspace rules fails with a named error, and every
 *  read of a file's contents calls `onRead`. */
export function workspaceFs(inner: InMemoryFs, onRead: () => void): IFileSystem {
  // Every new entry counts, directories too, so the regular files the host takes back stay within the limit.
  const admit = (targets: readonly string[]): void => {
    for (const target of targets) {
      if (workspacePath(target.slice(1)) === undefined) {
        throw refused(target, "the path breaks the workspace path rules");
      }
    }
    const present = new Set(inner.getAllPaths());
    const added = targets.filter((target) => !present.has(target)).length;
    if (added > 0 && present.size + added > WORK_FILES_MAX) {
      throw refused(targets[0] ?? "/", `/work holds its ${String(WORK_FILES_MAX)} entry limit`);
    }
  };
  const admitted = async <T>(targets: readonly string[], write: () => Promise<T>): Promise<T> => {
    admit(targets);
    return await write();
  };
  const read = <T>(contents: () => Promise<T>): Promise<T> => {
    onRead();
    return contents();
  };
  // A copy or a move inside /work lands a whole subtree, so each path it would create is checked first.
  const subtree = (source: string, destination: string): string[] =>
    under(inner.getAllPaths(), source).map((path) => `${destination}${path.slice(source.length)}`);
  return {
    readFile: (path, options) => read(() => inner.readFile(path, options)),
    readFileBytes: (path) => read(() => inner.readFileBytes(path)),
    readFileBuffer: (path) => read(() => inner.readFileBuffer(path)),
    exists: (path) => inner.exists(path),
    stat: (path) => inner.stat(path),
    lstat: (path) => inner.lstat(path),
    readdir: (path) => inner.readdir(path),
    readdirWithFileTypes: (path) => inner.readdirWithFileTypes(path),
    readlink: (path) => inner.readlink(path),
    realpath: (path) => inner.realpath(path),
    resolvePath: (base, path) => inner.resolvePath(base, path),
    getAllPaths: () => inner.getAllPaths(),
    rm: (path, options) => inner.rm(path, options),
    chmod: (path, mode) => inner.chmod(path, mode),
    utimes: (path, atime, mtime) => inner.utimes(path, atime, mtime),
    writeFile: (path, content, options) => admitted([path], () => inner.writeFile(path, content, options)),
    appendFile: (path, content, options) => admitted([path], () => inner.appendFile(path, content, options)),
    mkdir: (path, options) => admitted([path], () => inner.mkdir(path, options)),
    createExclusive: (path, options) => admitted([path], () => inner.createExclusive(path, options)),
    link: (existing, newPath) => admitted([newPath], () => inner.link(existing, newPath)),
    cp: (source, destination, options?: CpOptions) => admitted(subtree(source, destination), () => inner.cp(source, destination, options)),
    mv: (source, destination) => admitted(subtree(source, destination), () => inner.mv(source, destination)),
    // A symbolic link never leaves the child, so a script that makes one would lose it silently at the end of the run.
    symlink: (_target, linkPath) => Promise.reject(refused(linkPath, "/work holds no symbolic links")),
  };
}
