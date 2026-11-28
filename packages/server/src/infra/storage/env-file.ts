// The `.env` rewrite behind the owner's in-app sign-in switch (D255). Each write replaces the file whole: a new file
// beside it, flushed, then renamed over it, so a crash leaves the old bytes or the new ones and never half a file. A
// symlinked `.env` is rewritten at its target, and the file keeps its permission bits, since it can hold secrets.

import { randomUUID } from "node:crypto";
import { open, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { EnvEdit } from "@orb/kit/env-file";
import { applyEnvEdits } from "@orb/kit/env-file";
import { isMissingFile } from "#primitives/errno";

// A `.env` the switch creates is readable by its owner alone.
const NEW_FILE_MODE = 0o600;
// The owner, group and other permission bits are the low nine bits of a mode.
const PERMISSION_SPACE = 0o1000;

/** Applies `edits` to the file, or creates it under `newFileHeader`.
 *  @throws the file system error when the file cannot be read or replaced; the file is then unchanged. */
export type EditEnvFile = (edits: readonly EnvEdit[], newFileHeader: string) => Promise<void>;

interface FileState {
  readonly text: string | null;
  readonly mode: number;
}

async function targetOf(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (isMissingFile(error)) {
      return path;
    }
    throw error;
  }
}

async function stateOf(target: string): Promise<FileState> {
  try {
    const [text, stats] = await Promise.all([readFile(target, "utf8"), stat(target)]);
    return { text, mode: stats.mode % PERMISSION_SPACE };
  } catch (error) {
    if (isMissingFile(error)) {
      return { text: null, mode: NEW_FILE_MODE };
    }
    throw error;
  }
}

async function replaceWhole(target: string, text: string, mode: number): Promise<void> {
  const temp = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  try {
    const handle = await open(temp, "wx", mode);
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** The editor over the `.env` file at `path`. */
export function createEnvFileEditor(path: string): EditEnvFile {
  return async (edits, newFileHeader) => {
    const target = await targetOf(path);
    const before = await stateOf(target);
    await replaceWhole(target, applyEnvEdits(before.text, edits, newFileHeader), before.mode);
  };
}
