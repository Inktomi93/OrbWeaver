// @subject packages/workbench/src/index.ts
// Importing the workbench door loads no TypeScript into the app process: the compiler belongs to the checker child,
// and the server imports the door at boot whether or not any user has a buddy. Each import runs in a fresh Node
// process, because this test process has loaded TypeScript already.
import { spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@orb/testkit/node";

const REPO = fileURLToPath(new URL("../../", import.meta.url));

// The CommonJS cache holds every CommonJS module the process loaded, including one an ES module imported.
async function loadsTypeScript(specifier: string): Promise<boolean> {
  const source = `import { createRequire } from "node:module";
await import(${JSON.stringify(specifier)});
const loaded = Object.keys(createRequire(process.cwd() + "/").cache);
process.stdout.write(JSON.stringify(loaded.some((path) => /[\\\\/]typescript[\\\\/]lib[\\\\/]typescript\\.js$/u.test(path))));`;
  const child = spawn(process.execPath, ["--input-type=module", "--eval", source], { cwd: REPO, env: {}, stdio: ["ignore", "pipe", "inherit"] });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  await once(child, "close");
  expect(child.exitCode).toBe(0);
  return output === "true";
}

test("importing the workbench door leaves TypeScript unloaded", { tags: ["slow"] }, async () => {
  expect(await loadsTypeScript("@orb/workbench")).toBe(false);
  // Positive control: the toolchain door, which the checker child imports, does load it.
  expect(await loadsTypeScript("@orb/plugin-toolchain")).toBe(true);
});
