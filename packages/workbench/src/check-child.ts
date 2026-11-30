// The checker child process: one strict compile of the workspace against the SDK, held in memory, then exit. A
// pathological type can keep the checker busy for as long as it likes, so the host bounds this process's heap and wall
// time. It starts under the same permission model as the bash child (`sandbox.ts`), reading only the code it loads.
// The emitted bytes come back with the diagnostics, so `build`, `run` and the install check share one compile.
import { join, relative, resolve, sep } from "node:path";
import { compilePluginFiles } from "@orb/plugin-toolchain";
import type { CheckVerdict } from "./check-protocol.ts";
import { checkSeedSchema } from "./check-protocol.ts";
import { BUILD_OUTPUT_DIRECTORY } from "./commands.ts";
import { finishWithHost, readHostFrames } from "./host-channel.ts";
import { CHECK_DIAGNOSTICS_MAX } from "./limits.ts";

// Every workspace path maps under one made-up host root, resolved so it is absolute on Windows as well. Nothing exists
// on disk there: the compiler reads only the map below and the TypeScript lib directory.
const ROOT = resolve("/orb-workbench");
const WORK = join(ROOT, "work");
const { promise: seeded, resolve: seedReceived } = Promise.withResolvers<unknown>();
readHostFrames(seedReceived);
const seed = checkSeedSchema.parse(await seeded);
const files = new Map([
  ...seed.work.map(([path, bytes]) => [join(WORK, ...path.split("/")), bytes] as const),
  ...seed.sdk.map(([path, bytes]) => [join(ROOT, "sdk", ...path.split("/")), bytes] as const),
]);
const result = await compilePluginFiles(
  { pluginDirectory: WORK, sdkDirectory: join(ROOT, "sdk"), outputDirectory: join(WORK, ...BUILD_OUTPUT_DIRECTORY.split("/")) },
  files,
);
// A diagnostic names its file as the script sees it, `/work/main.ts`, never the made-up host root.
const scriptPath = (file: string): string => {
  const offset = relative(ROOT, resolve(file));
  return offset.startsWith("..") ? file : `/${offset.split(sep).join("/")}`;
};
const workPath = (file: string): string => relative(WORK, resolve(file)).split(sep).join("/");
const diagnostics = result.diagnostics.map(({ file, line, column, message }) => `${scriptPath(file)}:${String(line)}:${String(column)} ${message}`);
// A file of garbage can raise more diagnostics than a verdict carries; the first ones are what to fix, so the last
// line counts the rest instead of the whole verdict failing as malformed.
const shown =
  diagnostics.length <= CHECK_DIAGNOSTICS_MAX
    ? diagnostics
    : [
        ...diagnostics.slice(0, CHECK_DIAGNOSTICS_MAX - 1),
        `check: ${String(diagnostics.length - (CHECK_DIAGNOSTICS_MAX - 1))} more diagnostics not shown; fix these first`,
      ];
finishWithHost({
  diagnostics: shown,
  artifacts: result.artifacts.map(({ runtime, outputPath, bytes }) => ({ runtime, path: workPath(outputPath), bytes })),
  obsolete: result.obsoleteOutputPaths.map(workPath),
} satisfies CheckVerdict);
