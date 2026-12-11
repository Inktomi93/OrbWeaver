// @subject packages/server/src/infra/storage/user-runtime-dir.ts
// The spawn plugin directory every agent-sdk spawn names holds exactly the plugin's files, private to the server, and a
// spawn always finds it whole: the runtime skips a missing plugin path without an error and then sends the host facts
// the plugin leaves out, so a deleted directory or a changed file must be restored before the next spawn reads it.
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import { AGENT_SDK_PLUGIN_FILES } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { ownedTempDir } from "@orb/testkit/node/helpers";
import { createUserRuntimeDirs } from "#server/infra/storage/index.ts";

// The modes a fresh write gives, spelled as the outcome. Windows has no file modes.
const PRIVATE_DIR = 0o700;
const PRIVATE_FILE = 0o600;
const PERMISSION_BITS = 0o777;
const HAS_FILE_MODES = process.platform !== "win32";

const pluginFiles = AGENT_SDK_PLUGIN_FILES.map((file) => ({ path: join(...file.path), text: file.text }));

function permissionsOf(path: string): number {
  // biome-ignore lint/suspicious/noBitwiseOperators: a permission mask is a bitwise AND.
  return statSync(path).mode & PERMISSION_BITS;
}

// Every file under the directory with its text, keyed by its path relative to the directory.
function filesUnder(dir: string): { readonly path: string; readonly text: string }[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => ({ path: relative(dir, path), text: readFileSync(path, "utf8") }))
    .toSorted((a, b) => a.path.localeCompare(b.path));
}

const wholePlugin = pluginFiles.toSorted((a, b) => a.path.localeCompare(b.path));

async function runtimeDirsIn(owner: AsyncDisposableStack): Promise<{ readonly spawnPlugin: () => string }> {
  return createUserRuntimeDirs(await ownedTempDir(owner, "orb-user-runtime-dir-"));
}

test.skipIf(!HAS_FILE_MODES)("the plugin directory holds exactly the plugin's files, readable by the server alone", async () => {
  await using owner = new AsyncDisposableStack();
  const dir = (await runtimeDirsIn(owner)).spawnPlugin();
  expect(filesUnder(dir)).toEqual(wholePlugin);
  const directories = [dir, ...new Set(AGENT_SDK_PLUGIN_FILES.map((file) => join(dir, ...file.path.slice(0, -1))))];
  expect(directories.map(permissionsOf)).toEqual(directories.map(() => PRIVATE_DIR));
  expect(pluginFiles.map((file) => permissionsOf(join(dir, file.path)))).toEqual(pluginFiles.map(() => PRIVATE_FILE));
});

test("a spawn after the plugin directory is deleted finds it whole again, at the same path", async () => {
  await using owner = new AsyncDisposableStack();
  const runtime = await runtimeDirsIn(owner);
  const dir = runtime.spawnPlugin();
  rmSync(dir, { recursive: true, force: true });
  expect(runtime.spawnPlugin()).toBe(dir);
  expect(filesUnder(dir)).toEqual(wholePlugin);
});

test("a spawn restores a plugin file that was emptied or rewritten, and leaves no staging file beside it", async () => {
  await using owner = new AsyncDisposableStack();
  const runtime = await runtimeDirsIn(owner);
  const dir = runtime.spawnPlugin();
  const [manifest, , register] = pluginFiles;
  if (manifest === undefined || register === undefined) {
    throw new Error("the plugin has a manifest and a register module");
  }
  writeFileSync(join(dir, manifest.path), "");
  writeFileSync(join(dir, register.path), "export const register = () => {};\n");
  runtime.spawnPlugin();
  expect(filesUnder(dir)).toEqual(wholePlugin);
});
