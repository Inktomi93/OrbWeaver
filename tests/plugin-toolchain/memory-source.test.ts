// The author compiler over a file set held in memory, the source the buddy's `check` compiles /work from. The compiler
// reads only the map and the TypeScript lib directory: a host file outside both reads as missing, even when it exists.
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { compilePluginFiles } from "../../packages/plugin-toolchain/src/index.ts";

const ROOT = resolve("/orb-memory-source");
const encoder = new TextEncoder();
const MAIN = 'const host = orb.host(1);\nhost.log.info("hello");\n';

async function project(repoRoot: string, main: string): Promise<Map<string, Uint8Array>> {
  const sdkDirectory = join(repoRoot, "packages/plugin-sdk");
  const declarations = (await readdir(sdkDirectory)).filter((name) => name.endsWith(".d.ts"));
  return new Map([
    [join(ROOT, "work", "main.ts"), encoder.encode(main)],
    ...(await Promise.all(declarations.map(async (name) => [join(ROOT, "sdk", name), new Uint8Array(await readFile(join(sdkDirectory, name)))] as const))),
  ]);
}

const compile = (files: ReadonlyMap<string, Uint8Array>): ReturnType<typeof compilePluginFiles> =>
  compilePluginFiles({ pluginDirectory: join(ROOT, "work"), sdkDirectory: join(ROOT, "sdk"), outputDirectory: join(ROOT, "out") }, files);

test("a plugin held in memory compiles against the SDK held beside it", async ({ repoRoot }) => {
  const result = await compile(await project(repoRoot, MAIN));
  expect(result.diagnostics).toEqual([]);
  expect(result.artifacts.map(({ runtime }) => runtime)).toEqual(["main"]);
});

test("a host file outside the map reads as missing to the compiler, though it exists on disk", async ({ repoRoot }) => {
  const onDisk = join(repoRoot, "packages/plugin-sdk/shared.d.ts");
  await expect(readFile(onDisk, "utf8")).resolves.toContain("declare");
  const result = await compile(await project(repoRoot, `/// <reference path="${onDisk.replaceAll("\\", "/")}" />\n${MAIN}`));
  expect(result.diagnostics.map(({ message }) => message)).toEqual([expect.stringMatching(/^File '.*shared\.d\.ts' not found\.$/u)]);
  expect(result.artifacts).toEqual([]);
});

test("a source missing from the map is reported as a missing entry", async () => {
  const result = await compile(new Map());
  expect(result.diagnostics.map(({ message }) => message)).toEqual(["main.ts is required"]);
});
