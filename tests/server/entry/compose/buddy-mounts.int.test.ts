// The buddy workbench mounts resolve the SDK through Node's module resolution, so they read the same in an install whose
// SDK is not the server package's sibling directory. The case copies the reader into such a layout and runs it in a
// fresh Node process: the import resolves from the copy's own location, which no in-process import can move.
// @subject packages/server/src/entry/compose/buddy-mounts.ts
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "@orb/testkit/node";
import { testProcessEnv } from "@orb/tooling/floor/process/process-env";

const READER = fileURLToPath(new URL("../../../../packages/server/src/entry/compose/buddy-mounts.ts", import.meta.url));
const SDK_MANIFEST = fileURLToPath(new URL("../../../../packages/plugin-sdk/package.json", import.meta.url));
const SDK_MARKER = "declare const layoutMarker: true;";
const SKILL_MARKER = "# A fixture skill";
const EXAMPLE_MARKER = "export const fixture = 1;";
const SLUG = "fixture-plugin";

const run = promisify(execFile);

async function writeAt(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

test("the mounts read the SDK Node resolves, in a layout where it is not the server's sibling", async () => {
  await using resources = new AsyncDisposableStack();
  const root = await mkdtemp(join(tmpdir(), "buddy-mounts-layout-"));
  resources.defer(() => rm(root, { recursive: true, force: true }));
  // The server sits under srv/, the SDK under vendor/, and only the node_modules link names the SDK, as an install
  // that hoists its workspace links does. A path counted up from the reader lands in srv/ and finds nothing.
  const reader = join(root, "srv", "server", "src", "entry", "compose", "buddy-mounts.ts");
  const sdk = join(root, "vendor", "orb-plugin-sdk");
  await mkdir(dirname(reader), { recursive: true });
  await copyFile(READER, reader);
  await mkdir(sdk, { recursive: true });
  await copyFile(SDK_MANIFEST, join(sdk, "package.json"));
  await writeAt(join(sdk, "main.d.ts"), SDK_MARKER);
  await writeAt(join(sdk, "README.md"), "# SDK");
  await writeAt(join(sdk, "notes.txt"), "not a declaration");
  await writeAt(join(sdk, "nested", "inner.d.ts"), "declare const nested: true;");
  await writeAt(join(sdk, "skills", "fixture", "SKILL.md"), SKILL_MARKER);
  await mkdir(join(root, "node_modules", "@orb"), { recursive: true });
  await symlink(sdk, join(root, "node_modules", "@orb", "plugin-sdk"), "junction");

  const driver = join(root, "driver.mjs");
  await writeFile(
    driver,
    [
      `import { readAuthorMounts } from ${JSON.stringify(pathToFileURL(reader).href)};`,
      "const text = (map) => Object.fromEntries([...map].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]));",
      `const source = new Map([["main.ts", new TextEncoder().encode(${JSON.stringify(EXAMPLE_MARKER)})]]);`,
      `const mounts = await readAuthorMounts({ showcaseSlugs: [${JSON.stringify(SLUG)}], readShowcaseSource: async () => source });`,
      "process.stdout.write(JSON.stringify({ sdk: text(mounts.sdk), skills: text(mounts.skills), examples: text(mounts.examples) }));",
    ].join("\n"),
  );
  const { stdout } = await run(process.execPath, [driver], { cwd: root, env: testProcessEnv() });

  expect(JSON.parse(stdout)).toStrictEqual({
    sdk: { "README.md": "# SDK", "main.d.ts": SDK_MARKER },
    skills: { "fixture/SKILL.md": SKILL_MARKER },
    examples: { [`${SLUG}/main.ts`]: EXAMPLE_MARKER },
  });
});
