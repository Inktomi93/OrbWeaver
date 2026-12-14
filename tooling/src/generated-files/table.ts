// The one table of checked-in generated files: each row names its outputs, the modules its generator imports, the
// files it reads by path, the command that writes the outputs and the check that fails a stale copy. The commit hooks
// in lefthook.yml read it, so a new generated file is one row here. tests/tooling/generated-files/table.repo.int.test.ts
// holds each row's imports equal to its generator's import closure, one glob per directory the closure reaches.
// Rows run in table order and a regenerated output counts as staged for the rows after it: the token outputs feed the
// appearance sheet and the owner-CSS surface, and the plugin author support feeds the showcase bundles.
// Globs follow `path.matchesGlob` from `node:path`; the outputs are also handed to git as `:(glob)` pathspecs.
// Out of the table, since no staged source can leave them stale: the corpus fixture (`pnpm corpus:publish` writes a new
// directory), drizzle snapshots (generated on main only), and packages/default-content/embeddings.json, whose rows are
// keyed by content hash, so a stale copy is a cache miss (packages/default-content/src/embeddings.ts).
import { PLUGIN_CONTRACT, PLUGIN_SDK, SHOWCASE_BUNDLES } from "../floor/shared-facts/plugin-surface.ts";
import type { CurrencyProof } from "./currency.ts";
import { docIndexesCurrent } from "./currency.ts";

interface GeneratedFileRowBase {
  readonly name: string;
  /** The files the command writes, as repository globs without braces: git pathspecs, which carry them too, have none. */
  readonly outputs: readonly string[];
  /** The repository modules the generator imports, one glob per directory, plumbing and validation-only aside. */
  readonly imports: readonly string[];
  /** The files the generator reads by path or harvests, and the lockfile when a third-party tool shapes its bytes. */
  readonly reads: readonly string[];
  /** The command that writes the outputs, run from the repository root; also the next step a refusal prints. */
  readonly command: readonly [string, ...string[]];
  /** Modules the generator imports only to validate its input: a change there can refuse a run, never change its bytes. */
  readonly validationOnly?: readonly string[];
}

/** A row the hook regenerates and restages; `freshness` is the test or script that fails a stale output. */
interface RegeneratedRow extends GeneratedFileRowBase {
  readonly mechanism: "regenerate";
  readonly freshness: string;
  /** The outputs list one line per source doc: a rewritten line that names no staged doc is drift already on the branch. */
  readonly reportsDrift?: true;
  /** A cheaper proof that the commit leaves the outputs current; the command runs only when it fails. */
  readonly provenCurrent?: CurrencyProof;
}

/** A row whose command needs the network, so no offline check exists: a staged source must travel with its outputs, or the hook's rerun must leave them unchanged. */
interface CoStagedRow extends GeneratedFileRowBase {
  readonly mechanism: "co-staged";
  readonly freshness: null;
}

export type GeneratedFileRow = RegeneratedRow | CoStagedRow;

// A lockfile change can move a generator's third-party formatter, compiler, schema library or image reader.
const LOCKFILE = "pnpm-lock.yaml";

const under = (root: string, directories: readonly string[]): string[] => directories.map((directory) => `${root}/${directory}/**`);

// The kit and contracts directories the appearance sheet's import closure reaches; the owner-CSS surface imports it.
const APPEARANCE_IMPORTS = [
  ...under("packages/contracts/src", ["identity", "settings", "theme", "versioned-config"]),
  ...under("packages/kit/src", ["appearance-manifest", "font-scale", "guards", "ids", "json", "message-author", "safe-color", "theme-derivation"]),
  "packages/ui/src/tokens/**",
];

// The contracts and kit directories the plugin author support's registry imports reach through their package doors.
const PLUGIN_REGISTRY_IMPORTS = [
  ...under("packages/contracts/src", [
    "assets",
    "automation",
    "card-face",
    "character",
    "chat",
    "databank",
    "embeddings",
    "events",
    "identity",
    "imagery",
    "import",
    "inference",
    "notifications",
    "persona",
    "plugin",
    "portability",
    "preset",
    "prose-slot",
    "providers",
    "refinery",
    "regex",
    "rpc",
    "rpg",
    "search",
    "settings",
    "settings-catalog",
    "tag",
    "theme",
    "versioned-config",
    "word-lists",
    "workloads",
    "world-info",
  ]),
  ...under("packages/kit/src", [
    "assets",
    "card-frame",
    "cel",
    "chunk",
    "content",
    "custom-parameters",
    "dice",
    "errors",
    "font-scale",
    "guards",
    "guided",
    "ids",
    "image-sniff",
    "injection",
    "json",
    "json-schema",
    "macro",
    "message-author",
    "message-role",
    "objects",
    "persona",
    "phrase-ban",
    "pubsub",
    "recall",
    "regex",
    "safe-color",
    "semver",
    "slug",
    "speaker-label",
    "stable-stringify",
    "strings",
    "tag",
    "time",
    "tokens",
    "weather",
    "world-info",
    "zod-schema",
  ]),
];

/**
 * The modules a generator imports only to run: process spawning, host budgets, the CLI runner, the git door and the
 * artifact paths. A change there can break a generator but never changes what it writes, so no row triggers on it.
 */
export const GENERATOR_PLUMBING: readonly string[] = [
  "tooling/src/floor/{artifacts,cli,git,host,process}/**",
  "packages/kit/src/{env-file,error-message,guards,ids,time}/**",
];

export const GENERATED_FILES: readonly GeneratedFileRow[] = [
  {
    name: "design tokens",
    mechanism: "regenerate",
    outputs: ["packages/ui/src/styles/theme.css", "packages/ui/src/tokens/index.ts", "packages/ui/src/tokens/themes.gen.ts"],
    imports: [
      "packages/ui/{tokens.build,tokens.near-duplicate,tokens.pigments,tokens.tones,token-contract}.ts",
      "packages/ui/src/content/**",
      ...under("packages/kit/src", ["objects", "path-containment", "strings", "theme-derivation"]),
    ],
    reads: ["packages/ui/src/tokens/**/*.json", LOCKFILE],
    command: ["pnpm", "--filter", "@orb/ui", "tokens:build"],
    freshness: "tests/ui/styles/generated-theme-drift.repo.int.test.ts",
  },
  {
    name: "appearance channel sheet",
    mechanism: "regenerate",
    outputs: ["packages/client/src/styles/appearance-channel.gen.css"],
    imports: ["packages/client/appearance-channel.build.ts", ...APPEARANCE_IMPORTS],
    reads: [LOCKFILE],
    command: ["pnpm", "--filter", "@orb/client", "appearance:build"],
    freshness: "tests/client/styles/appearance-channel-drift.repo.int.test.ts",
  },
  {
    name: "owner CSS surface",
    mechanism: "regenerate",
    outputs: ["packages/client/owner-css-surface.ts"],
    imports: [
      "packages/client/{owner-css-surface.build,appearance-channel.build}.ts",
      "packages/client/src/owner-css/**",
      "packages/ui/src/content/**",
      ...APPEARANCE_IMPORTS,
    ],
    // The build harvests slots from every module under the two source roots, and shell classes from the shell sheets.
    reads: [
      "packages/{client,ui}/src/**/*.{ts,tsx}",
      "packages/client/src/features/app-shell/surfaces/shell.css",
      "packages/client/src/features/app-shell/surfaces/shell/**/*.css",
      LOCKFILE,
    ],
    command: ["pnpm", "--filter", "@orb/client", "surface:build"],
    freshness: "tests/client/owner-css-surface.repo.int.test.ts",
  },
  {
    name: "plugin author support",
    mechanism: "regenerate",
    outputs: ["packages/plugin-toolchain/src/support.generated.ts", "packages/plugin-sdk/skills/README.md"],
    imports: [
      "scripts/generate-plugin-author-support.ts",
      "packages/plugin-toolchain/src/**",
      "tooling/src/plugin-author-skills/**",
      ...PLUGIN_REGISTRY_IMPORTS,
    ],
    // The skill set and the declaration files whose names every skill must cover.
    reads: [`${PLUGIN_SDK}skills/**`, `${PLUGIN_SDK}*.d.ts`, LOCKFILE],
    command: ["pnpm", "plugin:author-support"],
    freshness: "pnpm check:plugin-author-support",
  },
  {
    name: "buddy pet pack",
    mechanism: "regenerate",
    outputs: ["packages/contracts/src/buddy/cozy-pixel-animals.generated.json"],
    imports: ["scripts/{buddy-pet-pack,generate-buddy-pet-pack}.ts"],
    reads: ["packages/client/public/pets/cozy-pixel-animals/**", LOCKFILE],
    command: ["pnpm", "buddy:pet-pack"],
    freshness: "pnpm check:buddy-pet-pack",
  },
  {
    name: "showcase release entries",
    mechanism: "regenerate",
    outputs: ["packages/showcase-plugins/release-entries.json"],
    // The plugin contracts carry the entry names and the zip entry time the packer stamps, so they move the bytes.
    imports: [
      "tooling/src/plugin-author-showcase/**",
      "tooling/src/floor/shared-facts/plugin-surface.ts",
      "packages/plugin-toolchain/src/**",
      "packages/showcase-plugins/src/**",
      `${PLUGIN_CONTRACT}**`,
    ],
    // The bundle sources and the SDK the toolchain compiles them against.
    reads: [`${SHOWCASE_BUNDLES}**`, "packages/showcase-plugins/package.json", `${PLUGIN_SDK}**`, LOCKFILE],
    command: ["pnpm", "--filter", "@orb/showcase-plugins", "build"],
    // The bundle bytes are the transpiled sources, the raw manifest, the assets and the plugin contracts above; the rest of
    // contracts and kit reach the compile only through manifest and registration validation.
    validationOnly: ["packages/contracts/src/**", "packages/kit/src/**"],
    freshness: "pnpm --filter @orb/showcase-plugins check:artifacts",
  },
  {
    name: "biome config",
    mechanism: "regenerate",
    outputs: ["biome.json"],
    imports: ["tooling/src/biome-config/**"],
    reads: [LOCKFILE],
    command: ["pnpm", "biome:write"],
    freshness: "pnpm biome:check",
  },
  {
    name: "doc indexes",
    mechanism: "regenerate",
    outputs: ["docs/adr/README.md", "docs/law/README.md", "docs/plans/README.md", "docs/work/README.md", "docs/plans/*/tasks.md"],
    imports: ["tooling/src/doc/**", "tooling/src/floor/prose/**", ...under("packages/kit/src", ["objects", "path-containment", "strings"])],
    reads: ["docs/{adr,law,work}/*.md", "docs/plans/**/*.md", LOCKFILE],
    command: ["pnpm", "doc", "index"],
    freshness: "tests/tooling/doc/ops/check.int.test.ts",
    reportsDrift: true,
    provenCurrent: docIndexesCurrent,
  },
  {
    name: "unicode handle-key tables",
    mechanism: "co-staged",
    outputs: ["packages/kit/src/handle-key/unicode-data.ts"],
    imports: ["scripts/generate-unicode-handle-key.ts"],
    reads: [],
    command: ["node", "scripts/generate-unicode-handle-key.ts"],
    freshness: null,
  },
];
