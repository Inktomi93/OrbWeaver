// The one table of checked-in generated files: each row names its outputs, the sources that decide their bytes, the
// command that writes them and the check that fails a stale copy. The pre-commit job in lefthook.yml reads it, so a new
// generated file is one row here.
// Rows run in table order and a regenerated output counts as staged for the rows after it: the token outputs feed the
// appearance sheet and the owner-CSS surface, and the plugin author support feeds the showcase bundles.
// Globs follow `path.matchesGlob` from `node:path`; the outputs are also handed to git as `:(glob)` pathspecs.

interface GeneratedFileRowBase {
  readonly name: string;
  /** The files the command writes, as repository globs without braces: git pathspecs, which carry them too, have none. */
  readonly outputs: readonly string[];
  /** Every file whose change can change an output's bytes, as repository globs. */
  readonly sources: readonly string[];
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
}

/** A row whose command needs the network, so no offline check exists: a staged source must travel with its outputs. */
interface CoStagedRow extends GeneratedFileRowBase {
  readonly mechanism: "co-staged";
  readonly freshness: null;
}

export type GeneratedFileRow = RegeneratedRow | CoStagedRow;

// A lockfile change can move a generator's third-party formatter, compiler or image reader.
const LOCKFILE = "pnpm-lock.yaml";

/**
 * The modules a generator imports only to run: process spawning, host budgets, the CLI runner, the git door and the
 * artifact paths. A change there can break a generator but never changes what it writes, so no row triggers on it.
 */
export const GENERATOR_PLUMBING: readonly string[] = ["tooling/src/floor/{artifacts,cli,git,host,process}/**", "packages/kit/src/{env-file,error-message}/**"];

export const GENERATED_FILES: readonly GeneratedFileRow[] = [
  {
    name: "design tokens",
    mechanism: "regenerate",
    outputs: ["packages/ui/src/styles/theme.css", "packages/ui/src/tokens/index.ts", "packages/ui/src/tokens/themes.gen.ts"],
    sources: [
      "packages/ui/{tokens.build,tokens.near-duplicate,tokens.pigments,tokens.tones,token-contract}.ts",
      "packages/ui/src/tokens/**",
      "packages/ui/src/content/**",
      "packages/kit/src/{path-containment,strings,theme-derivation}/**",
      LOCKFILE,
    ],
    command: ["pnpm", "--filter", "@orb/ui", "tokens:build"],
    freshness: "tests/ui/styles/generated-theme-drift.repo.int.test.ts",
  },
  {
    name: "appearance channel sheet",
    mechanism: "regenerate",
    outputs: ["packages/client/src/styles/appearance-channel.gen.css"],
    sources: [
      "packages/client/appearance-channel.build.ts",
      "packages/contracts/src/{identity,settings,theme,versioned-config}/**",
      "packages/kit/src/**",
      "packages/ui/src/tokens/**",
      LOCKFILE,
    ],
    command: ["pnpm", "--filter", "@orb/client", "appearance:build"],
    freshness: "tests/client/styles/appearance-channel-drift.repo.int.test.ts",
  },
  {
    name: "owner CSS surface",
    mechanism: "regenerate",
    outputs: ["packages/client/owner-css-surface.ts"],
    sources: [
      "packages/client/{owner-css-surface.build,appearance-channel.build}.ts",
      // The build harvests slots and shell classes from every source file under these roots.
      "packages/client/src/**",
      "packages/ui/src/**",
      "packages/contracts/src/{identity,settings,theme,versioned-config}/**",
      "packages/kit/src/**",
      LOCKFILE,
    ],
    command: ["pnpm", "--filter", "@orb/client", "surface:build"],
    freshness: "tests/client/owner-css-surface.repo.int.test.ts",
  },
  {
    name: "plugin author support",
    mechanism: "regenerate",
    outputs: ["packages/plugin-toolchain/src/support.generated.ts", "packages/plugin-sdk/skills/README.md"],
    sources: [
      "scripts/generate-plugin-author-support.ts",
      "packages/contracts/src/**",
      "packages/kit/src/**",
      "packages/plugin-toolchain/src/**",
      // The skill set and the declaration files whose names every skill must cover.
      "packages/plugin-sdk/**",
      "tooling/src/plugin-author-skills/**",
      LOCKFILE,
    ],
    command: ["pnpm", "plugin:author-support"],
    freshness: "pnpm check:plugin-author-support",
  },
  {
    name: "buddy pet pack",
    mechanism: "regenerate",
    outputs: ["packages/contracts/src/buddy/cozy-pixel-animals.generated.json"],
    sources: ["scripts/{buddy-pet-pack,generate-buddy-pet-pack}.ts", "packages/client/public/pets/cozy-pixel-animals/**", LOCKFILE],
    command: ["pnpm", "buddy:pet-pack"],
    freshness: "pnpm check:buddy-pet-pack",
  },
  {
    name: "showcase release entries",
    mechanism: "regenerate",
    outputs: ["packages/showcase-plugins/release-entries.json"],
    sources: ["packages/showcase-plugins/**", "packages/plugin-toolchain/src/**", "packages/plugin-sdk/**", "tooling/src/plugin-author-showcase/**", LOCKFILE],
    command: ["pnpm", "--filter", "@orb/showcase-plugins", "build"],
    // The bundle bytes are the transpiled sources, the raw manifest and the assets; contracts and kit reach the
    // compile only through manifest and registration validation.
    validationOnly: ["packages/contracts/src/**", "packages/kit/src/**"],
    freshness: "pnpm --filter @orb/showcase-plugins check:artifacts",
  },
  {
    name: "biome config",
    mechanism: "regenerate",
    outputs: ["biome.json"],
    sources: ["tooling/src/biome-config/**", LOCKFILE],
    command: ["pnpm", "biome:write"],
    freshness: "pnpm biome:check",
  },
  {
    name: "doc indexes",
    mechanism: "regenerate",
    outputs: ["docs/adr/README.md", "docs/law/README.md", "docs/plans/README.md", "docs/work/README.md", "docs/plans/*/tasks.md"],
    sources: [
      "docs/{adr,law,work}/*.md",
      "docs/plans/**/*.md",
      "tooling/src/doc/**",
      "tooling/src/floor/prose/**",
      "packages/kit/src/{path-containment,strings}/**",
      LOCKFILE,
    ],
    command: ["pnpm", "doc", "index"],
    freshness: "tests/tooling/doc/ops/check.int.test.ts",
    reportsDrift: true,
  },
  {
    name: "unicode handle-key tables",
    mechanism: "co-staged",
    outputs: ["packages/kit/src/handle-key/unicode-data.ts"],
    sources: ["scripts/generate-unicode-handle-key.ts"],
    command: ["node", "scripts/generate-unicode-handle-key.ts"],
    freshness: null,
  },
];
