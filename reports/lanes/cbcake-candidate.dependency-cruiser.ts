// Lane cb-cake scratch: the real config plus the candidate cake rules, with the native cache and metrics on. It measures
// the design in reports/lanes/cbcake-dependency-cake.md; it is not product policy and nothing imports it.
//
// Every table below is a proposed shared-facts row set: the comment above each names its proposed home under
// tooling/src/floor/shared-facts/. `CBCAKE_SET` picks which candidate families join the real rules, so one run can
// measure a family alone: `all` (default), or a comma list of family keys from FAMILIES.
import process from "node:process";
import type { IConfiguration, IForbiddenRuleType, IRequiredRuleType } from "dependency-cruiser";
import base from "../../.dependency-cruiser.ts";
import { INFERENCE_TIERS } from "../../tooling/src/floor/shared-facts/inference-tiers.ts";
import { TEST_KIND_DEFINITIONS } from "../../tooling/src/floor/testing/test-kinds.ts";

// ---------------------------------------------------------------------------------------------------------------
// The generator: one table of bands, lowest first, becomes one rule per band that refuses every band above it, plus
// one rule per band whose members are peers that may not import each other, plus one rule that refuses an import of
// an unplaced child. A member is a directory (`name`) or a root file (`name.ts`).
// ---------------------------------------------------------------------------------------------------------------
interface Band {
  readonly members: readonly string[];
  // Peers in this band import no other member of it.
  readonly independent?: boolean;
  // A type-only import from this band to a higher one stays legal.
  readonly typesUp?: boolean;
}
interface Cake {
  readonly cake: string;
  // The directory the bands sit under, as a `from` regex; it may hold one capture group, which `toRoot` reads as `$1`.
  readonly root: string;
  readonly toRoot?: string;
  readonly bands: readonly Band[];
  readonly comment: string;
  // Refuse an import of a child of the root that no band places.
  readonly placed?: boolean;
  // Importers under the root the band rules skip.
  readonly fromNot?: string;
}
const esc = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
// `re:` marks a member written as a regex, for a band that must carve a child out of a sibling's prefix.
const member = (name: string): string => {
  if (name.startsWith("re:")) {
    return name.slice(3);
  }
  return name.includes(".") ? `${esc(name)}$` : `${esc(name)}/`;
};
const label = (name: string): string => name.replace(/^re:/u, "").replaceAll(/[^a-z0-9-]+/gu, "-").replace(/-ts-?$|-tsx-?$/u, "").replace(/-+$/u, "");
const anyOf = (names: readonly string[]): string => `(?:${names.map(member).join("|")})`;
function cakeRules({ cake, root, toRoot = root, bands, comment, placed = true, fromNot }: Cake): IForbiddenRuleType[] {
  const rules: IForbiddenRuleType[] = [];
  bands.forEach((band, index) => {
    const above = bands.slice(index + 1).flatMap(({ members }) => members);
    const next = bands[index + 1]?.members[0];
    if (next !== undefined) {
      rules.push({
        name: `${cake}-${label(band.members[0] ?? "")}-below-${label(next)}`,
        comment,
        severity: "error",
        from: { path: `${root}${anyOf(band.members)}`, ...(fromNot === undefined ? {} : { pathNot: fromNot }) },
        to: { path: `${toRoot}${anyOf(above)}`, ...(band.typesUp ? { dependencyTypesNot: ["type-only", "type-import"] } : {}) },
      });
    }
    if (band.independent && band.members.length > 1) {
      const peers = `(${band.members.map(member).join("|")})`;
      rules.push({
        name: `${cake}-${label(band.members[0] ?? "")}-peers-independent`,
        comment: `${comment} Members of one band are peers and import no other member.`,
        severity: "error",
        from: { path: `${root}${peers}` },
        to: { path: `${toRoot}${anyOf(band.members)}`, pathNot: `${toRoot}$${root.includes("(") ? 2 : 1}` },
      });
    }
  });
  if (placed) {
    const all = bands.flatMap(({ members }) => members);
    rules.push({
      name: `${cake}-child-placed`,
      comment: `Every child of the ${cake} root sits in a band of its table, so no edge passes the band rules unjudged.`,
      severity: "error",
      from: {},
      to: { path: `${toRoot.replaceAll(/\$\d/gu, "[^/]+")}(?!${all.map(member).join("|")})[^/]+(?:/|$)` },
    });
  }
  return rules;
}

// ---------------------------------------------------------------------------------------------------------------
// Tables. Each is lowest first.
// ---------------------------------------------------------------------------------------------------------------

// Proposed home: shared-facts/packages.ts. The workspace package cake (Core-0 §2): each package and the workspace
// packages it may import. `typeOnly` names a target reached only by a type edge (the AppRouter bridge).
const PACKAGE_CAKE = {
  kit: [],
  contracts: ["kit"],
  db: ["contracts", "kit"],
  inference: ["contracts", "kit"],
  "default-content": ["kit"],
  ui: ["kit"],
  "plugin-sdk": [],
  "plugin-toolchain": ["contracts"],
  "showcase-plugins": ["contracts", "kit"],
  workbench: ["contracts", "kit", "plugin-toolchain"],
  server: ["contracts", "db", "default-content", "inference", "kit", "showcase-plugins", "workbench"],
  client: ["contracts", "kit", "ui"],
} as const satisfies Readonly<Record<string, readonly string[]>>;
const PACKAGE_TYPE_BRIDGES: Readonly<Record<string, string>> = {
  client: "^packages/server/dist/router-types/packages/server/src/index\\.d\\.ts$",
};
const packageCakeRules = (): IForbiddenRuleType[] =>
  Object.entries(PACKAGE_CAKE).map(([pkg, may]) => ({
    name: `package-cake-${pkg}`,
    comment: "A workspace package imports only itself and the packages its PACKAGE_CAKE row names (Core-0 §2).",
    severity: "error",
    from: { path: `^packages/${pkg}/` },
    to: {
      path: "^packages/",
      pathNot: [`^packages/(?:${[pkg, ...may].join("|")})/`, ...(PACKAGE_TYPE_BRIDGES[pkg] === undefined ? [] : [PACKAGE_TYPE_BRIDGES[pkg]])],
    },
  }));

// Proposed home: shared-facts/packages.ts beside PACKAGE_CAKE. The repository layers above the packages: tooling sits
// above the packages, the testkit above tooling, and the test, script and runner trees on top (Core-0 §5, §9).
const TEST_FILE = `(?:${TEST_KIND_DEFINITIONS.map(({ suffix }) => esc(suffix)).join("|")})$`;
const REPO_LAYERS: Cake = {
  cake: "repo",
  root: "^",
  bands: [
    { members: ["packages"] },
    { members: ["tooling"] },
    // The testkit's own modules; a testkit self-test is a test file and sits with the tests (fromNot).
    { members: ["tests/support"] },
    { members: ["scripts", "re:tests/(?!support/)", "playwright"] },
  ],
  comment: "The repository layers: packages, then tooling, then the testkit, then the test, script and runner trees.",
  placed: false,
  fromNot: TEST_FILE,
};

// Proposed home: shared-facts/placement.ts, which already holds SERVER_TIERS in this order (exported).
const SERVER_TIERS = ["primitives", "foundation", "infra", "ports", "domain", "transport", "entry"] as const;
const SERVER_LAYERS: Cake = {
  cake: "server",
  root: "^packages/server/src/",
  bands: [...SERVER_TIERS.map((tier) => ({ members: [tier] })), { members: ["index.ts"] }],
  comment: "Server layers import only layers below them (Core-0 §3, SERVER_TIERS); the ports tier sits between infra and domain (D367).",
};

// Proposed home: shared-facts/domain-template.ts. The per-domain template (Core-0 §4), lowest first. `*` is every named
// subsystem; root singletons other than the composition files sit with the subsystems.
const DOMAIN = "^packages/server/src/domain/([^/]+)/";
const DOMAIN_TO = "^packages/server/src/domain/$1/";
const DOMAIN_COMPOSITION = ["service.ts", "context.ts", "index.ts", "workload-contributions.ts", "teaching-contribution.ts"];
const DOMAIN_FIXED = ["codec", "contract", "substrate", "persistence", "verbs"];
const SUBSYSTEM = `(?!${DOMAIN_FIXED.map(member).join("|")}|${DOMAIN_COMPOSITION.map(member).join("|")})[^/]+(?:/|$)`;
const domainTemplateRules = (): IForbiddenRuleType[] => [
  {
    name: "domain-slot-contract-states-types",
    comment: "A domain's contract/ imports its own domain only from contract/ and codec/, by any edge (Core-0 §4, 5174).",
    severity: "error",
    from: { path: `${DOMAIN}contract/` },
    to: { path: DOMAIN_TO, pathNot: `${DOMAIN_TO}(?:contract|codec)/` },
  },
  {
    name: "domain-slot-substrate-below-persistence",
    comment: "substrate/ reaches only contract/, codec/ and substrate/ of its domain at run time.",
    severity: "error",
    from: { path: `${DOMAIN}substrate/` },
    to: { path: DOMAIN_TO, pathNot: `${DOMAIN_TO}(?:contract|codec|substrate)/`, dependencyTypesNot: ["type-only", "type-import"] },
  },
  {
    name: "domain-slot-persistence-below-subsystems",
    comment: "persistence/ reaches only contract/, codec/, substrate/ and persistence/ of its domain at run time.",
    severity: "error",
    from: { path: `${DOMAIN}persistence/` },
    to: { path: DOMAIN_TO, pathNot: `${DOMAIN_TO}(?:contract|codec|substrate|persistence)/`, dependencyTypesNot: ["type-only", "type-import"] },
  },
  {
    name: "domain-slot-subsystems-below-verbs",
    comment: "A named subsystem never reaches its domain's verbs/ or composition files at run time.",
    severity: "error",
    from: { path: `${DOMAIN}${SUBSYSTEM}` },
    to: { path: `${DOMAIN_TO}(?:verbs/|${DOMAIN_COMPOSITION.map(member).join("|")})`, dependencyTypesNot: ["type-only", "type-import"] },
  },
  {
    name: "domain-slot-below-composition",
    comment: "Only the composition files build a domain: no other slot imports service.ts, context.ts, index.ts or a contribution file, by any edge (Core-0 §4, 5174).",
    severity: "error",
    from: { path: `${DOMAIN}(?:${DOMAIN_FIXED.map(member).join("|")}|${SUBSYSTEM})` },
    to: { path: `${DOMAIN_TO}${anyOf(DOMAIN_COMPOSITION)}` },
  },
];

// Proposed home: shared-facts/inference-tiers.ts, a backends row set beside INFERENCE_TIERS.
const INFERENCE_BACKENDS: Cake = {
  cake: "inference-backends",
  root: "^packages/inference/src/backends/",
  bands: [
    { members: ["http"] },
    { members: ["wire"] },
    { members: ["language-model"] },
    { members: ["agent-sdk", "anthropic-messages", "google", "local-light", "openai-compat"], independent: true },
    { members: ["dispatch-copy.ts", "dispatch.ts", "providers.ts"] },
  ],
  comment: "Backends seams, lowest first: http, wire, language-model, then the wires as peers, then the dispatch files.",
};

// Proposed home: shared-facts/client-tiers.ts (5172 restates the law in this order).
const CLIENT_TIERS: Cake = {
  cake: "client",
  root: "^packages/client/src/",
  bands: [
    { members: ["lib", "owner-css"], independent: true },
    { members: ["state"] },
    { members: ["data", "forms"], typesUp: false },
    { members: ["components"] },
    { members: ["features"] },
    { members: ["compose"] },
    { members: ["routes"] },
    { members: ["dev", "styles"], independent: true },
    { members: ["main.tsx"] },
    { members: ["entry.ts", "index.ts"] },
  ],
  comment: "Client tiers import only tiers below them: lib, state, data and forms, components, features, compose, routes, main.tsx.",
};
// Proposed home: shared-facts/client-tiers.ts. A feature slice's buckets (5168 adds the definitions bucket).
const CLIENT_FEATURE: Cake = {
  cake: "client-feature",
  root: "^packages/client/src/features/([^/]+)/",
  toRoot: "^packages/client/src/features/$1/",
  bands: [{ members: ["lib"] }, { members: ["hooks"] }, { members: ["components"] }, { members: ["surfaces"] }, { members: ["anchors"] }, { members: ["index.ts"] }],
  comment: "A feature slice's buckets import only buckets below them: lib, hooks, components, surfaces, anchors, the door.",
};

// Proposed home: shared-facts/ui-areas.ts (5135).
const UI_AREAS: Cake = {
  cake: "ui",
  root: "^packages/ui/src/",
  bands: [
    { members: ["tokens"] },
    { members: ["lib"] },
    { members: ["art"] },
    { members: ["primitives"] },
    { members: ["layout", "charts", "markdown", "stream", "content", "code-editor", "diff", "fuzzy-search"], independent: true },
    { members: ["fonts", "styles"] },
  ],
  comment: "UI areas import only areas below them: tokens, lib, art, primitives, then the independent groups.",
};

// Proposed home: shared-facts/contracts-tiers.ts (5170). The owner's order: identity, inference, preset, chat, the
// feature modules, the aggregators.
const CONTRACTS_TIERS: Cake = {
  cake: "contracts",
  root: "^packages/contracts/src/",
  bands: [
    {
      members: [
        "identity",
        "rpc",
        "prose-slot",
        "versioned-config",
        "card-face",
        "theme",
        "tag",
        "uploads",
        "word-lists",
        "events",
        "extraction",
        "assets",
        "session",
        "diagnostics",
        "tool-use",
      ],
    },
    { members: ["inference", "providers", "credentials", "role-clients"] },
    { members: ["preset"] },
    { members: ["chat"] },
    {
      members: [
        "auth-config",
        "automation",
        "buddy",
        "character",
        "databank",
        "discovery",
        "embeddings",
        "imagery",
        "notifications",
        "persona",
        "plugin",
        "refinery",
        "regex",
        "roster-preset",
        "rpg",
        "search",
        "world-info",
      ],
    },
    { members: ["settings", "settings-catalog", "workloads", "prose", "refusal", "stream", "portability", "import", "stats", "debug", "user-bus", "index.ts"] },
  ],
  comment: "Contracts modules form an ordered cake: identity, inference, preset, chat, feature modules, aggregators (5170).",
};

// Proposed home: shared-facts/db-tiers.ts (5171 extended).
const DB_TIERS: Cake = {
  cake: "db",
  root: "^packages/db/src/",
  bands: [
    { members: ["custom-types"] },
    { members: ["schema", "buddy"] },
    { members: ["client/driver"] },
    { members: ["query"] },
    { members: ["re:client/(?!driver/)"] },
    { members: ["tenancy"] },
    { members: ["index.ts", "migrations"] },
  ],
  comment: "Db layers: DDL builders, schema, the driver contract, query helpers, the client, tenancy, the door.",
  placed: false,
};

// Proposed home: shared-facts/placement.ts, an entry row set beside SERVER_TIERS.
const ENTRY_LAYERS: Cake = {
  cake: "server-entry",
  root: "^packages/server/src/entry/",
  bands: [
    { members: ["auth", "node-flags.ts", "rate-limit-gate.ts", "check-media.ts"] },
    { members: ["contract"] },
    { members: ["import"] },
    { members: ["http"] },
    { members: ["app.ts"] },
    { members: ["boot"] },
    { members: ["compose"] },
    { members: ["lifecycle.ts", "reset-owner-password.ts"] },
    { members: ["index.ts"] },
  ],
  comment: "The composition root's layers: auth and leaf files, contract, import, http, app.ts, boot, compose, the process files.",
};

// Proposed home: shared-facts/areas.ts. The areas a folder-scope cycle rule covers, one rule each.
const CYCLE_AREAS = {
  kit: "^packages/kit/src",
  contracts: "^packages/contracts/src",
  db: "^packages/db/src",
  inference: "^packages/inference/src",
  ui: "^packages/ui/src",
  "client-tiers": "^packages/client/src(?!/features)",
  "client-features": "^packages/client/src/features",
  "server-primitives": "^packages/server/src/primitives",
  "server-foundation": "^packages/server/src/foundation",
  "server-infra": "^packages/server/src/infra",
  "server-ports": "^packages/server/src/ports",
  "server-domain": "^packages/server/src/domain",
  "server-transport": "^packages/server/src/transport",
  "server-entry": "^packages/server/src/entry",
  "server-layers": "^packages/server/src/[^/]+$",
  workbench: "^packages/workbench/src",
  "plugin-toolchain": "^packages/plugin-toolchain/src",
  "default-content": "^packages/default-content/src",
  tooling: "^tooling/src",
  testkit: "^tests/support",
} as const;
const folderCycleRules = (): IForbiddenRuleType[] =>
  Object.entries(CYCLE_AREAS).map(([area, path]) => ({
    name: `folder-cycle-${area}`,
    comment: "A folder cycle names no owner for the shared half; file cycles are no-circular's.",
    severity: "error",
    scope: "folder",
    from: { path },
    to: { path, circular: true },
  }));

// The ruled levels a folder-scope instability rule measures: the children of each root.
const INSTABILITY_LEVELS = {
  "server-layers": "^packages/server/src/[^/]+$",
  "inference-areas": "^packages/inference/src/[^/]+$",
  "ui-areas": "^packages/ui/src/[^/]+$",
  "client-tiers": "^packages/client/src/[^/]+$",
  "kit-modules": "^packages/kit/src/[^/]+$",
  "contracts-modules": "^packages/contracts/src/[^/]+$",
  "server-domains": "^packages/server/src/domain/[^/]+$",
} as const;
const instabilityRules = (): IForbiddenRuleType[] =>
  Object.entries(INSTABILITY_LEVELS).map(([level, path]) => ({
    name: `instability-${level}`,
    comment: "A folder at a ruled level depends only on folders at least as stable as itself.",
    severity: "warn",
    scope: "folder",
    from: { path },
    to: { path, moreUnstable: true },
  }));

// A module of a shared floor has readers in two places, or it is not shared.
const sharedFloorRules = (): IForbiddenRuleType[] => [
  {
    name: "kit-module-shared",
    comment: "A kit module has production readers in two files outside kit at least (Core-0 §2: two or more packages run it).",
    severity: "warn",
    from: { path: "^packages/", pathNot: "^packages/kit/" },
    module: { path: "^packages/kit/src/[^/]+/index\\.ts$", numberOfDependentsLessThan: 2 },
  },
  {
    name: "server-primitive-shared",
    comment: "A server primitive has production readers in two server files outside primitives at least.",
    severity: "warn",
    from: { path: "^packages/server/src/", pathNot: "^packages/server/src/primitives/" },
    module: { path: "^packages/server/src/primitives/[^/]+/index\\.ts$", numberOfDependentsLessThan: 2 },
  },
];

// No package file imports a door of an ancestor folder: its own module's door or the package root door.
const ancestorDoorRules = (): IForbiddenRuleType[] => [
  {
    name: "no-own-ancestor-door",
    comment: "A file enters its own module and package by file, never through an ancestor door that re-exports it.",
    severity: "error",
    from: { path: "^packages/[^/]+/src/" },
    to: { path: "/index\\.tsx?$", ancestor: true },
  },
];

// Proposed home: shared-facts/lazy-loaders.ts. Every package file that may load a module with `import()`, and why.
const LAZY_LOADERS = {
  "packages/server/src/entry/index.ts": "loads the lifecycle after the process flags, so a flag refusal costs no graph",
  "packages/server/src/entry/reset-owner-password.ts": "the operator reset loads the process seams after its argument check",
  "packages/inference/src/backends/local-light/model-worker.ts": "the model Worker loads its cache after its first message",
  "packages/inference/src/backends/local-light/model-cache.ts": "the transformers runtime loads only when a local model runs",
  "packages/plugin-toolchain/src/cli.ts": "the toolchain CLI loads the toolchain after argv parsing",
  "packages/ui/src/charts/chart/chart.tsx": "the chart renderer loads behind the chart's lazy boundary",
  "packages/ui/src/markdown/shiki-plugin.ts": "each highlighting grammar loads when a fence names its language",
  "packages/ui/src/markdown/frame/frame-document.ts": "the server renderer loads only for a frame document",
  "packages/client/src/entry.ts": "the page entry loads the app after the polyfills",
  "packages/client/src/main.tsx": "the long-task tracer, the config sections and the dev handles load after first paint",
  "packages/client/src/routes/router.tsx": "the authed app loads behind the route's lazy boundary",
  "packages/client/src/lib/platform-polyfills.ts": "the Temporal polyfill loads only where the platform lacks it",
  "packages/client/src/lib/display-pass.worker.ts": "the display Worker loads the polyfills before its first pass",
  "packages/client/src/features/credentials/lib/pasted-fields.ts": "the YAML parser loads only for a pasted YAML block",
  "packages/client/src/features/preset/components/lazy-preset-editor.tsx": "the preset editor surface loads on open",
  "packages/client/src/features/regex/components/regex-editor-fields.tsx": "the code editor loads on open",
  "packages/client/src/features/plugin/components/plugin-scripted-surface.tsx": "the plugin UI guest host loads when a scripted surface mounts",
  "packages/client/src/features/config/components/theme-editor.tsx": "the theme CSS field loads on open",
} as const satisfies Readonly<Record<string, string>>;
const dynamicRules = (): IForbiddenRuleType[] => [
  {
    name: "dynamic-import-named-loaders",
    comment: "A package file loads a module with import() only when LAZY_LOADERS names it with its reason; a lazy edge hides from every boundary that reads static imports.",
    severity: "error",
    from: { path: "^packages/[^/]+/src/", pathNot: Object.keys(LAZY_LOADERS).map((path) => `^${esc(path)}$`) },
    to: { dynamic: true },
  },
];

// Proposed home: shared-facts/licenses.ts. The npm licenses the shipped packages may run.
const LICENSES_ALLOWED = ["MIT", "ISC", "Apache-2\\.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "BlueOak-1\\.0\\.0", "CC0-1\\.0", "Unlicense", "MPL-2\\.0", "Python-2\\.0", "CC-BY-4\\.0"];
const licenseRules = (): IForbiddenRuleType[] => [
  {
    name: "npm-license-allowed",
    comment: "A shipped package runs only npm code under a license LICENSES_ALLOWED names.",
    severity: "error",
    from: { path: "^packages/" },
    to: {
      dependencyTypes: ["npm", "npm-peer", "npm-optional"],
      licenseNot: `^\\(?(?:${LICENSES_ALLOWED.join("|")})(?: (?:OR|AND) (?:${LICENSES_ALLOWED.join("|")}))?\\)?$`,
    },
  },
];

// The candidate `required` rules: what a module must import.
const RUNNER_TEST_SUFFIXES = TEST_KIND_DEFINITIONS.filter(({ family }) => family === "unit" || family === "integration" || family === "contract").map(({ suffix }) =>
  esc(suffix),
);
const requiredRules = (): IRequiredRuleType[] => [
  {
    name: "tests-node-run-through-testkit",
    comment: "Every Vitest file reaches the testkit's composed test (`@orb/testkit/node` or `@orb/testkit/tooling`), so its fixtures, clock and ids are the kit's.",
    severity: "error",
    module: { path: `^tests/.*(?:${RUNNER_TEST_SUFFIXES.join("|")})$`, pathNot: "^tests/support/" },
    to: { path: "^tests/support/node/(?:index|fixtures|tool-fixtures)\\.ts$", reachable: true },
  },
  {
    name: "tests-ct-mount-through-testkit",
    comment: "Every component test takes its mount from the testkit's CT door (`@orb/testkit/ct-corpus`).",
    severity: "error",
    module: { path: "\\.ct\\.tsx$" },
    to: { path: "^tests/support/node/ct-corpus\\.ts$" },
  },
  {
    name: "tests-story-mounts-through-testkit",
    comment: "Every story module mounts the testkit's browser providers (`@orb/testkit/browser`).",
    severity: "error",
    module: { path: "^tests/(?!support/).*-stories\\.tsx$" },
    to: { path: "^tests/support/browser/" },
  },
  {
    name: "tests-server-int-through-composed-root",
    comment: "A server integration file outside the persistence tier reaches the composed root (`@orb/testkit/node/composed`).",
    severity: "warn",
    module: { path: "^tests/server/.*\\.int\\.test\\.ts$", pathNot: "/persistence/" },
    to: { path: "^tests/support/node/composed\\.ts$", reachable: true },
  },
  {
    name: "domain-door-forwards-service",
    comment: "A domain's door imports its own service.ts, the domain's one composition root (Core-0 §4).",
    severity: "error",
    module: { path: "^packages/server/src/domain/([^/]+)/index\\.ts$" },
    to: { path: "^packages/server/src/domain/$1/service\\.ts$" },
  },
  {
    name: "domain-service-reads-contract",
    comment: "A domain's service.ts types itself from its own contract/ (Core-0 §4).",
    severity: "error",
    module: { path: "^packages/server/src/domain/([^/]+)/service\\.ts$" },
    to: { path: "^packages/server/src/domain/$1/contract/" },
  },
  {
    name: "entry-process-reaches-composition",
    comment: "Each process entry reaches the composition root.",
    severity: "error",
    module: { path: "^packages/server/src/entry/(?:index|lifecycle|reset-owner-password)\\.ts$" },
    to: { path: "^packages/server/src/entry/compose/(?:index|process-seams)\\.ts$", reachable: true },
  },
];

// Drivers and registrars are built by the composition root and never import it.
const entryDriverRules = (): IForbiddenRuleType[] => [
  {
    name: "drivers-below-composition",
    comment: "Transport drivers and entry registrars are built by compose/ and never import it.",
    severity: "error",
    from: { path: ["^packages/server/src/transport/", "^packages/server/src/entry/(?:http|boot|auth|contract|import)/", "^packages/server/src/entry/app\\.ts$"] },
    to: { path: "^packages/server/src/entry/compose/" },
  },
];

// Section F: the ESLint import rows that are a bare edge, restated as dependency rules so one checker can own them.
const NPM = (pkg: string): string => `(?:^|/)node_modules/${esc(pkg)}/`;
const eslintEdgeRules = (): IForbiddenRuleType[] => [
  {
    name: "lint-modules-no-analysis-tool",
    comment: "D333: the lint modules never import an analysis tool (ESLint no-restricted-imports on tooling/src/eslint).",
    severity: "error",
    from: { path: ["^tooling/src/eslint/", "^eslint\\.config\\.ts$"] },
    to: { path: "^tooling/src/(?:brand-flow|brand-names|css-names|unwired)/" },
  },
  {
    name: "secure-headers-one-home",
    comment: "The security headers module owns every policy header (SERVER_IMPORT_HOMES row secure-headers).",
    severity: "error",
    from: { path: "^packages/", pathNot: "^packages/server/src/entry/http/security-headers\\.ts$" },
    to: { path: NPM("hono") + "dist/(?:types/)?middleware/secure-headers/" },
  },
  {
    name: "raw-egress-package-one-home",
    comment: "A raw fetch package runs only in the egress door (orb/no-raw-egress's package half).",
    severity: "error",
    from: { path: "^packages/", pathNot: "^packages/server/src/infra/network/egress\\.ts$" },
    to: { path: ["undici", "node-fetch", "cross-fetch", "axios", "got", "ky"].map(NPM), dependencyTypesNot: ["type-only", "type-import"] },
  },
  {
    name: "raw-socket-one-home",
    comment: "Node's HTTP and socket client modules run only in the network infra (orb/no-raw-http-client's module half).",
    severity: "error",
    from: { path: ["^packages/server/src/", "^packages/inference/src/", "^packages/workbench/src/"], pathNot: "^packages/server/src/infra/network/" },
    to: { path: "^(?:node:)?(?:http|https|http2|net|tls|dgram)$", dependencyTypesNot: ["type-only", "type-import"] },
  },
  {
    name: "sheet-via-composite",
    comment: "A feature or shared component reaches the drawer primitive only through the sheet composite (orb/sheet-via-composite).",
    severity: "error",
    from: { path: ["^packages/client/src/features/", "^packages/client/src/components/"], pathNot: "^packages/client/src/components/sheet-dialog\\.tsx$" },
    to: { path: "^packages/ui/src/primitives/drawer/" },
  },
  {
    name: "config-host-no-feature-import",
    comment: "The config content host reads bodies off the registries, never another feature (orb/config-host-no-feature-import).",
    severity: "error",
    from: { path: "^packages/client/src/features/config/" },
    to: { path: "^packages/client/src/features/(?!config/)" },
  },
  {
    name: "chat-engine-no-verbs",
    comment: "D19: the chat engine reads nothing from a verb layer, where the caller's Principal lives (orb/turn-identity-principal's source half).",
    severity: "error",
    from: { path: "^packages/server/src/domain/chat/engine/" },
    to: { path: "/verbs/" },
  },
  {
    name: "ui-barrel-variants-private",
    comment: "A ui barrel never re-exports its private variants (orb/ui-variants-barrel-private).",
    severity: "error",
    from: { path: ["^packages/ui/src/[^/]+/index\\.ts$", "^packages/ui/src/[^/]+/[^/]+/index\\.ts$"] },
    to: { path: ["/variants\\.ts$", "/variants\\.tsx$"], dependencyTypes: ["export"] },
  },
  {
    name: "only-doors-forward",
    comment: "Only a module door or a package root re-exports: a forward elsewhere hides surface knip cannot see (orb/no-type-forward's coarse edge).",
    severity: "warn",
    from: { path: "^packages/[^/]+/src/", pathNot: "/index\\.tsx?$" },
    to: { dependencyTypes: ["export"] },
  },
];

const FAMILIES = {
  package: packageCakeRules,
  repo: () => cakeRules(REPO_LAYERS),
  server: () => cakeRules(SERVER_LAYERS),
  entry: () => [...cakeRules(ENTRY_LAYERS), ...entryDriverRules()],
  domain: domainTemplateRules,
  backends: () => cakeRules(INFERENCE_BACKENDS),
  client: () => [...cakeRules(CLIENT_TIERS), ...cakeRules(CLIENT_FEATURE)],
  ui: () => cakeRules(UI_AREAS),
  contracts: () => cakeRules(CONTRACTS_TIERS),
  db: () => cakeRules(DB_TIERS),
  cycles: folderCycleRules,
  instability: instabilityRules,
  shared: sharedFloorRules,
  ancestor: ancestorDoorRules,
  dynamic: dynamicRules,
  license: licenseRules,
  eslint: eslintEdgeRules,
} as const satisfies Readonly<Record<string, () => IForbiddenRuleType[]>>;

const chosen = (process.env["CBCAKE_SET"] ?? "all").split(",");
const families = Object.entries(FAMILIES).filter(([key]) => chosen.includes("all") || chosen.includes(key));
const withRequired = chosen.includes("all") || chosen.includes("required");
const jsdoc = process.env["CBCAKE_JSDOC"] === "1";

// INFERENCE_TIERS is read so the scratch config fails loudly if the table moves.
if (INFERENCE_TIERS.length === 0) {
  throw new Error("INFERENCE_TIERS is empty");
}

const config = {
  ...base,
  forbidden: [...(base.forbidden ?? []), ...families.flatMap(([, family]) => family())],
  ...(withRequired ? { required: requiredRules() } : {}),
  options: {
    ...base.options,
    cache: { folder: "node_modules/.cache/cbcake-depcruise", strategy: "content", compress: false },
    metrics: true,
    ...(jsdoc ? { detectJSDocImports: true } : {}),
  },
} satisfies IConfiguration;

export default config;
