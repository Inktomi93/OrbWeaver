// The buddy workbench's read-only mounts (D366): /sdk holds the SDK's declarations and README, /skills its plugin-author
// skill set, and /examples the authored source of every shipped showcase plugin under its slug. The SDK is found through
// Node's module resolution from this module, never a path relative to the checkout, so the same read works in the
// workspace, a production install and the release image, whose `@orb/*` links sit in `/node_modules`.

import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkbenchMounts } from "@orb/workbench";

const SDK_MANIFEST = "@orb/plugin-sdk/package.json";
const SDK_README = "README.md";
const SDK_DECLARATION = ".d.ts";
// The SDK's `files` entry that ships the skill set.
const SDK_SKILLS = "skills";

// Every regular file under `directory`, keyed by `/`-separated path; the host separator is `\` on Windows.
async function treeOf(directory: string): Promise<Map<string, Uint8Array>> {
  const entries = (await readdir(directory, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
  const files = await Promise.all(
    entries.map(async (entry) => {
      const path = join(entry.parentPath, entry.name);
      return [relative(directory, path).split(sep).join("/"), new Uint8Array(await readFile(path))] as const;
    }),
  );
  return new Map(files.toSorted(([left], [right]) => left.localeCompare(right)));
}

interface ShowcaseSources {
  readonly showcaseSlugs: readonly string[];
  readonly readShowcaseSource: (slug: string) => Promise<ReadonlyMap<string, Uint8Array> | null>;
}

/** Read the three read-only mounts from the installed SDK and the shipped showcase plugins. */
export async function readAuthorMounts({ showcaseSlugs, readShowcaseSource }: ShowcaseSources): Promise<WorkbenchMounts> {
  const sdkDirectory = dirname(fileURLToPath(import.meta.resolve(SDK_MANIFEST)));
  const sdkTop = await treeOf(sdkDirectory);
  const sdk = new Map([...sdkTop].filter(([path]) => !path.includes("/") && (path.endsWith(SDK_DECLARATION) || path === SDK_README)));
  const examples = new Map<string, Uint8Array>();
  for (const slug of showcaseSlugs) {
    for (const [path, bytes] of (await readShowcaseSource(slug)) ?? []) {
      examples.set(`${slug}/${path}`, bytes);
    }
  }
  return { sdk, skills: await treeOf(join(sdkDirectory, SDK_SKILLS)), examples };
}
