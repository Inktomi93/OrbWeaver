// The checker child process: one strict compile of the workspace against the SDK, held in memory, then exit. A
// pathological type can keep the checker busy for as long as it likes, so the host bounds this process's heap and wall
// time. It starts under the same permission model as the bash child (`sandbox.ts`), reading only the code it loads.
import { join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { compilePluginFiles } from "@orb/plugin-toolchain";
import type { CheckVerdict } from "./check-protocol.ts";
import { checkSeedSchema } from "./check-protocol.ts";

// Every workspace path maps under one made-up host root, resolved so it is absolute on Windows as well. Nothing exists
// on disk there: the compiler reads only the map below and the TypeScript lib directory.
const ROOT = resolve("/orb-workbench");
const { promise: seeded, resolve: seedReceived } = Promise.withResolvers<unknown>();
process.once("message", seedReceived);
const seed = checkSeedSchema.parse(await seeded);
const files = new Map([
  ...seed.work.map(([path, bytes]) => [join(ROOT, "work", ...path.split("/")), bytes] as const),
  ...seed.sdk.map(([path, bytes]) => [join(ROOT, "sdk", ...path.split("/")), bytes] as const),
]);
const result = await compilePluginFiles({ pluginDirectory: join(ROOT, "work"), sdkDirectory: join(ROOT, "sdk"), outputDirectory: join(ROOT, "out") }, files);
// A diagnostic names its file as the script sees it, `/work/main.ts`, never the made-up host root.
const scriptPath = (file: string): string => {
  const offset = relative(ROOT, resolve(file));
  return offset.startsWith("..") ? file : `/${offset.split(sep).join("/")}`;
};
process.send?.({
  diagnostics: result.diagnostics.map(({ file, line, column, message }) => `${scriptPath(file)}:${String(line)}:${String(column)} ${message}`),
  artifacts: result.artifacts.map(({ runtime }) => runtime),
} satisfies CheckVerdict);
process.disconnect?.();
