import { fileURLToPath } from "node:url";
import type { KnipConfig, KnipConfiguration } from "knip";
import type { WorkspacePackage } from "./tooling/src/floor/shared-facts/packages.ts";
import { filesOnlyBridgesOf } from "./tooling/src/floor/shared-facts/packages.ts";
import { PLUGIN_SURFACE } from "./tooling/src/floor/shared-facts/plugin-surface.ts";
import { workspaceMembers } from "./tooling/src/floor/shared-facts/workspace.ts";

const PACKAGE_NAMES = new Map(workspaceMembers(fileURLToPath(new URL(".", import.meta.url))).map(({ name, directory }) => [directory, name]));
// The package names a package declares only to read their files.
const filesOnlyDependencies = (pkg: WorkspacePackage): string[] =>
  filesOnlyBridgesOf(pkg).flatMap((target) => {
    const name = PACKAGE_NAMES.get(`packages/${target}`);
    return name === undefined ? [] : [name];
  });

// The resolver owns public doors; Knip owns unused files, symbols and dependencies (D318).
export const config = {
  tags: ["-@public"],
  // A trailing ! marks a pattern production-visible. The production view counts the testkit doors, tooling, the
  // operator scripts and the CT story modules as consumers (PRODUCTION_CONSUMERS below); test files are left out,
  // so a production export only a test imports fails `pnpm knip:prod`.
  treatConfigHintsAsErrors: true,
  rules: {
    files: "error",
    dependencies: "error",
    devDependencies: "error",
    optionalPeerDependencies: "error",
    unlisted: "error",
    binaries: "error",
    unresolved: "error",
    exports: "error",
    types: "error",
    nsExports: "error",
    nsTypes: "error",
    duplicates: "error",
    enumMembers: "error",
    namespaceMembers: "error",
    catalog: "error",
    // Dependency-cruiser blocks cycles; Knip also reports them in its liveness graph.
    cycles: "warn",
  },
  workspaces: {
    ".": {
      // Analyze the source behind @orb/server's generated declaration-only package entry.
      paths: { "@orb/server": ["./packages/server/src/index.ts"] },
      "dependency-cruiser": { config: [".dependency-cruiser.ts"] },
      // The codemod program declares its types package through its own tsconfig outside the default glob.
      typescript: { config: ["tsconfig*.json", "tooling/src/codemods/tsconfig.json"] },
      // Operator scripts are direct Node entry points.
      entry: [
        "scripts/**/*.ts!",
        // The CT gallery discovers story modules by glob (playwright/index.tsx), which knip cannot follow.
        "tests/**/*-stories.tsx!",
        // The Stylelint config imports its rule table from this sibling, which holds the postcss-value-parser import.
        "stylelint-browser-support.ts",
        "stylelint-rules.ts",
        "playwright/**/*.{ts,tsx}",
        // The CT Vite transform reads this stylesheet as text rather than through an ESM import.
        "playwright/index.css",
        // Local-only configs require a private run at evaluation; analyze their imports without executing admission.
        "playwright-surface.config.ts",
        "playwright-surface-controls.config.ts",
      ],
      project: ["scripts/**/*.ts!", "tests/**/*-stories.tsx!", "tests/**/*.{ts,tsx}", "playwright/**/*.{ts,tsx,css}"],
      playwright: { config: ["playwright.config.ts", "playwright-ct.config.ts"] },
      // pino-pretty is a root devDependency the dev launcher's pretty log rides; its importer is the tooling
      // workspace (tooling/src/dev/ops/dev.ts), which knip credits to that workspace, not to the root.
      // @anthropic-ai/sdk is never imported; it is the peer pin for @anthropic-ai/claude-agent-sdk (pnpm-workspace.yaml).
      // typeid-js is resolved through the root node_modules by fixtures that copy packages/kit/src/ids (testkit-enforcement nativeProgram).
      // knip's Stryker plugin reads every `checkers` name as an `@stryker-mutator/<name>-checker` package; the
      // native checker is the in-repo plugin the config loads by path (tooling/src/mutation-checker/index.ts).
      // The compiler, not an import, reads three declaration packages once declaration checking is on:
      // `@rolldown/plugin-babel`'s and `babel-plugin-react-compiler`'s types import `@babel/core`, the latter's also
      // import `@babel/traverse`, and the patched `@electric-sql/pglite` types import `emscripten/modular.js`
      // (patches/@electric-sql__pglite@0.2.12.patch).
      // `claude-code` is the module Claude Code provides to a mod and its `claude plugin test` files at load, never an
      // npm package (.claude/marketplace/plugins/orb-board/tests/board.test.ts).
      ignoreDependencies: [
        "claude-code",
        "pino-pretty",
        "@anthropic-ai/sdk",
        "typeid-js",
        "@stryker-mutator/native-checker",
        "@types/babel__core",
        "@types/babel__traverse",
        "@types/emscripten",
      ],
      // knip's Stryker plugin only globs js and json configs; naming the `.ts` config credits the runner and checker.
      stryker: { config: ["stryker.config.ts"] },
    },
    // @orb/testkit: the doors come from package.json `exports`; these entries are loaded by path instead (the
    // vitest setupFiles warm, URL-loaded kernels, spawned SDK stand-ins) or are the package's own tests.
    "tests/support": {
      includeEntryExports: true,
      entry: [
        "node/composed-real.ts!",
        "node/refuse-model-kernel.ts!",
        "node/reference-head-kernel.ts!",
        "node/db-holder.ts!",
        "node/env-file-child.ts!",
        "node/migrate-data-layout.ts!",
        "node/sdk-private-diagnostic-root.ts!",
        // Gallery fixtures, discovered by the same glob as the story modules.
        "browser/*-fixtures.tsx!",
        "{iso,node,browser}/**/*.{test,int.test,suite.int.test,test-d,dom.test-d,ct}.{ts,tsx}",
      ],
      project: ["{iso,node,browser}/**/*.{ts,tsx}!"],
    },
    // @orb/tooling: every tool's cli.ts + index.ts are entries; floor modules are entries too
    // Shared floor modules are exported package entry points.
    tooling: {
      entry: [
        "src/*/cli.ts!",
        "src/*/index.ts!",
        "src/floor/*/*.ts!",
        "src/snap/lib/budgets.ts!",
        "src/codemods/*/scripts/*.ts!",
        "src/codemods/*/workflow.ts!",
      ],
      // Codemod fixtures are input/expected data for `codemod jssg test`, not modules.
      project: ["src/**/*.ts!", "!src/codemods/*/tests*/**"],
      // The heap arm loads chrome-devtools-mcp's browser-free parser through a version-pinned dynamic
      // subpath held in a constant. Knip cannot resolve that indirection, while the heap suite exercises
      // the installed module and its exact-version compatibility fence.
      ignoreDependencies: ["chrome-devtools-mcp"],
    },
    // Each library's exports map names its every door, so the entry list is empty: knip's default `src/{index,cli,main}`
    // glob would make a new `src/cli.ts` or `src/main.ts` an entry that no unused-file check judges.
    "packages/kit": { entry: [], includeEntryExports: true, project: ["src/**/*.ts!"] },
    "packages/contracts": { entry: [], includeEntryExports: true, project: ["src/**/*.ts!"] },
    "packages/db": { entry: [], includeEntryExports: true, project: ["src/**/*.ts!"] },
    // The door is judged like every other package's: an export the application does not import is dead. The exports
    // map's `.` is the one entry (ADR 0015), for the libraries' reason above.
    "packages/inference": {
      entry: [],
      includeEntryExports: true,
      project: ["src/**/*.ts!"],
      // Every import of the provider spec is `import type`, and the production view drops type-only imports, so strict
      // mode would read it as unused while dropping it breaks tsc.
      ignoreDependencies: ["@ai-sdk/provider!"],
    },
    // @orb/showcase-plugins: the imported TS surface is one reader module; `bundles/**` is authored guest TS
    // compiled by @orb/plugin-toolchain and no import graph reaches it by construction (the QuickJS realm has
    // no module loader), so the project glob stays scoped to src/ rather than accusing nine build inputs of
    // being dead files.
    // @orb/default-content: same shape as showcase-plugins — one reader module under src/, while
    // `avatars/**` + `demo-chats/**` are shipped BYTES no import graph reaches, so the project glob stays
    // scoped to src/ rather than accusing the content of being dead files.
    "packages/default-content": { project: ["src/**/*.ts!"] },
    // The bash and checker children and their `--import` preload start by path, which knip cannot follow.
    "packages/workbench": { entry: ["src/bash-child.ts!", "src/check-child.ts!", "src/sandbox-preload.ts!"], project: ["src/**/*.ts!"] },
    // The author tsconfigs name the SDK entries in `types`; knip credits @orb/plugin-sdk from them.
    "packages/showcase-plugins": {
      project: ["src/**/*.ts!"],
      typescript: { config: ["tsconfig.json", "tsconfig.author-main.json", "tsconfig.author-ui.json", "tsconfig.author-frame.json"] },
    },
    // Released authoring doors have consumers outside this workspace; internal modules remain checked.
    "packages/plugin-sdk": { includeEntryExports: false, project: ["**/*.ts!"] },
    // The released toolchain is one bundle (D266): @orb/contracts is a build input inlined into dist, so it stays a
    // devDependency, and the zod the inlined schemas import stays external as a declared dependency.
    // `scripts/release-plugin-authoring.ts` refuses a bundle import that is neither inlined nor declared. The `!` keeps
    // the ignore production-only; the default view accounts for both normally.
    "packages/plugin-toolchain": { ignoreDependencies: ["@orb/contracts!", "zod!"], includeEntryExports: false, project: ["src/**/*.ts!"] },
    "packages/ui": {
      includeEntryExports: true,
      // Component-owned types remain live through their public signatures, as in server and inference.
      ignoreExportsUsedInFile: { interface: true, type: true },
      // Entry set = the package.json subpath exports map (knip reads it) + tokens.build.ts, which is
      // auto-detected as an entry via the `tokens:build` package script that runs it.
      //
      // The bare `*.ts` row is the PACKAGE-ROOT devtime trio (`tokens.build.ts` · `token-contract.ts` ·
      // `tokens.near-duplicate.ts`) and it deliberately carries NO `!`: they are node-only build/verify
      // machinery, so they belong to the DEFAULT view (where their `ajv`/`style-dictionary` devDependencies
      // must stay accounted for) and NOT to the production view. Without the row, dropping `./token-contract`
      // from the exports map would leave `token-contract.ts` outside every project glob, and its ajv imports
      // read as unused devDependencies of @orb/ui. `src/**` keeps the `!` — that IS the shipped surface.
      project: ["src/**/*.{ts,tsx,css}!", "*.ts"],
    },
    "packages/server": {
      includeEntryExports: true,
      // Contract types remain importable even when their consumers use them through enclosing signatures.
      ignoreExportsUsedInFile: { interface: true, type: true },
      // The declaration compiler consumes src/index.ts; client imports resolve to its generated output.
      // The operator reset is a process entry the launcher and the container docs name by path.
      entry: ["src/entry/index.ts!", "src/entry/reset-owner-password.ts!", "src/index.ts!"],
      // Public entries come from package.json exports.
      // The shipped script entries are added for the production view below (PRODUCTION_SCRIPT_ENTRIES).
      project: ["src/**/*.ts!"],
      // A files bridge (PACKAGE_BRIDGES) is read through module resolution, which knip does not credit.
      ignoreDependencies: filesOnlyDependencies("server"),
    },
    "packages/client": {
      includeEntryExports: true,
      // main.tsx is auto-detected as an entry from index.html's <script type="module"> tag.
      entry: ["index.html"],
      // The bare `*.ts` row is the package-root devtime pair (`owner-css-surface.build.ts`, auto-detected through the
      // `surface:build` script, and the manifest it writes): node-only, so default view only, as in @orb/ui.
      project: ["src/**/*.{ts,tsx,css}!", "*.ts"],
      // Tailwind v4: the vite plugin (@tailwindcss/vite) requires the bare `tailwindcss` package
      // resolvable at build; nothing imports it directly.
      ignoreDependencies: ["tailwindcss"],
    },
  },
} satisfies KnipConfig;

// SHIPPED SCRIPT ENTRIES. knip's production view reads only a workspace's `start` script, so a file that
// ships through another script is invisible to it: `check-media.ts` runs on `postinstall` and again in the
// final image (Dockerfile). The default view already sees it through the script, where naming it again is a
// redundant-entry hint, so it is added for production alone.
const PRODUCTION_SCRIPT_ENTRIES = { "packages/server": ["src/entry/check-media.ts!"] } as const;

// PRODUCTION-TRUSTED FILES, by owner ruling; every other export is judged normally. The @orb/ui primitive
// doors keep each primitive's full Base UI part set as a component-library surface, because plugin house-UI node
// kinds may grow. The tenancy and portability registries are compile-time guards production never reads: the
// identity law places TABLE_SCOPING beside the schema, and D329 places the portability registries and their value
// shapes beside the compose root. Their suites read them, and the compiler checks them where they stand.
const PRODUCTION_TRUSTED = {
  "packages/ui": ["src/primitives/*/index.ts"],
  "packages/db": ["src/tenancy/index.ts"],
  "packages/server": ["src/entry/compose/portability.ts", "src/entry/contract/portability.ts"],
} as const;

// PRODUCTION OPERATORS. The files an operator runs by hand drive production as a consumer does, so the production
// view ignores them with the consumers below; the unwired graph classes their roots operator rather than consumer
// (tooling/src/unwired/engine/roots.ts), the one fact knip's own view cannot hold.
const PRODUCTION_OPERATORS = { ".": ["scripts/**"] } as const;

// PRODUCTION CONSUMERS. The testkit doors, tooling and the CT story modules drive production,
// so the production view follows their imports into the shipped packages. A story mounts the shipped component
// through its feature door (Spine-Testing §7), so a mounting door stays only while a story mounts it. A spec or test
// file is never a consumer. These consumers' own exports, files and dependencies are judged by the default view,
// where tests are consumers too; the production view leaves them out of its report.
const PRODUCTION_CONSUMERS = { ".": ["tests/**"], "tests/support": ["**", "package.json"], tooling: ["**", "package.json"] } as const;

// TOOL DOORS (Spine-Testing §9). `pnpm knip:tools` asks the production view of the tooling and root workspaces, and
// there tooling is judged instead of passed as a consumer, so an export only a test reaches fails: a door a suite drives
// must be one a run takes. The root workspace is asked too, so a root script that imports a tool through its package
// door keeps that export live; asked alone, tooling sees none of its importers outside it. A tool's index only re-exports, so its rows are left to each export's home, where a home production reads
// through the index stays live and a test-only one still fails.
const TOOLING = "tooling";
const TOOL_INDEXES = "src/*/index.ts";

/** The CLI flags knip hands a function config (`--production`, and `--strict`, which implies it). */
interface KnipModeArgs {
  readonly production?: boolean;
  readonly strict?: boolean;
  readonly workspace?: readonly string[];
}

// `KnipConfig` also admits the function form this file's default export takes; the object arm carries workspaces.
type WorkspaceConfig = NonNullable<Exclude<KnipConfig, (...args: never) => unknown>["workspaces"]>[string];

/** knip accepts a pattern list as one string or an array. */
function patternList(patterns: string | readonly string[] | undefined): readonly string[] {
  if (patterns === undefined) {
    return [];
  }
  return typeof patterns === "string" ? [patterns] : patterns;
}

// Guests compile against and call the published plugin surface from outside the tree, so no in-tree use judges what
// it exports: each entry's exports are ignored in the deepest workspace that holds it.
function publishSurface(workspaces: Record<string, WorkspaceConfig>): void {
  for (const entry of PLUGIN_SURFACE) {
    const name = Object.keys(workspaces)
      .filter((held) => entry.path.startsWith(`${held}/`))
      .toSorted((a, b) => b.length - a.length)[0];
    const workspace = name === undefined ? undefined : workspaces[name];
    if (name !== undefined && workspace !== undefined) {
      const published = { [`${entry.path.slice(name.length + 1)}**`]: ["exports", "types"] } satisfies NonNullable<WorkspaceConfig["ignoreIssues"]>;
      workspaces[name] = { ...workspace, ignoreIssues: { ...workspace.ignoreIssues, ...published } };
    }
  }
}

function configFor({ production = false, strict = false, workspace: asked = [] }: KnipModeArgs): KnipConfiguration {
  if (!(production || strict)) {
    return config;
  }
  const toolDoors = asked.includes(TOOLING);
  const workspaces: Record<string, WorkspaceConfig> = { ...config.workspaces };
  for (const [name, entries] of Object.entries(PRODUCTION_SCRIPT_ENTRIES)) {
    const workspace = workspaces[name] ?? {};
    workspaces[name] = { ...workspace, entry: [...patternList(workspace.entry), ...entries] };
  }
  const consumers = Object.entries(PRODUCTION_CONSUMERS).filter(([name]) => !(toolDoors && name === TOOLING));
  for (const [name, ignored] of [...Object.entries(PRODUCTION_OPERATORS), ...consumers]) {
    const workspace = workspaces[name] ?? {};
    workspaces[name] = { ...workspace, ignore: [...patternList(workspace.ignore), ...ignored] };
  }
  // Spine-Testing §9: a test imports a constant, limit, id, error or pure rule from its production home. An export
  // that production executes in its own file is therefore live; one that only tests use still fails.
  for (const [name, workspace] of Object.entries(workspaces)) {
    workspaces[name] = { ...workspace, ignoreExportsUsedInFile: true };
  }
  const trustedFiles: Record<string, readonly string[]> = toolDoors ? { ...PRODUCTION_TRUSTED, [TOOLING]: [TOOL_INDEXES] } : PRODUCTION_TRUSTED;
  for (const [name, files] of Object.entries(trustedFiles)) {
    const workspace = workspaces[name] ?? {};
    const trusted: NonNullable<WorkspaceConfig["ignoreIssues"]> = {};
    for (const file of files) {
      trusted[file] = ["exports", "types"];
    }
    workspaces[name] = { ...workspace, ignoreIssues: { ...workspace.ignoreIssues, ...trusted } };
  }
  publishSurface(workspaces);
  return { ...config, tags: [], includeEntryExports: true, ignoreExportsUsedInFile: true, workspaces };
}

// knip's config loader requires the default export; biome.json's config-file block admits it for this file.
export default configFor;

export { PRODUCTION_OPERATORS as operators };
