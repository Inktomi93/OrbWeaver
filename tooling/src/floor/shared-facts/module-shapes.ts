// Where a package's modules sit (Core-0 §1.2). A file directly under `src` is its own module; under a grouping
// directory each child is a module, so a file directly under it is one too. `.dependency-cruiser.ts` builds the subpath
// rule from this table, and `eslint.config.ts` reads which files are doors from it.
// - The server's `ports/` groups one module per file, `ports/<domain>.ts` and `ports/<domain>.needs.ts` (D367), with no
//   index door: the domain-tier rules judge a use edge by the ports file it names.

import { INFERENCE_AREAS } from "./inference-tiers.ts";

/** The grouping directories under each package's `src`; `*` makes every top directory a grouping one. */
export const GROUPING_DIRS = {
  server: ["entry", "transport", "domain", "ports", "infra", "foundation", "primitives"],
  inference: INFERENCE_AREAS.grouping,
  client: ["features"],
  ui: ["*"],
  db: [],
  contracts: [],
  kit: [],
  workbench: [],
} as const satisfies Readonly<Record<string, readonly string[]>>;

const SOURCE_FILE = "*.{ts,tsx}";

/** Globs for every door a module offers: its index file, and each file that is a module of its own. */
export function moduleDoorGlobs(): string[] {
  const grouped = Object.entries(GROUPING_DIRS).flatMap(([pkg, dirs]: [string, readonly string[]]) =>
    dirs.map((dir) => `packages/${pkg}/src/${dir}/${SOURCE_FILE}`),
  );
  return ["packages/*/src/**/index.{ts,tsx}", `packages/*/src/${SOURCE_FILE}`, ...grouped];
}
