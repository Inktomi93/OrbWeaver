import { builtinModules } from "node:module";
import { relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { DependencyType, IConfiguration, IForbiddenRuleType, IRequiredRuleType, SeverityType } from "dependency-cruiser";
import ts from "typescript";
import clientPackage from "./packages/client/package.json" with { type: "json" };
import contractsPackage from "./packages/contracts/package.json" with { type: "json" };
import dbPackage from "./packages/db/package.json" with { type: "json" };
import inferencePackage from "./packages/inference/package.json" with { type: "json" };
import kitPackage from "./packages/kit/package.json" with { type: "json" };
import serverPackage from "./packages/server/package.json" with { type: "json" };
import uiPackage from "./packages/ui/package.json" with { type: "json" };
import workbenchPackage from "./packages/workbench/package.json" with { type: "json" };
import { CONFIRMED_ACTION_MINT_HOMES } from "./tooling/src/eslint/ui-feature-policy.ts";
import { exactPathPattern } from "./tooling/src/floor/paths/exact-path-pattern.ts";
import { CYCLE_AREAS, INSTABILITY_LEVELS } from "./tooling/src/floor/shared-facts/cake-areas.ts";
import {
  ANY_TIER_ENFORCED,
  DOMAIN_PLACEMENT_RULE,
  DOMAIN_ROWS,
  PLACED_FOLDERS,
  ranksBelow,
  rowsInside,
  tierEnforced,
} from "./tooling/src/floor/shared-facts/domain-tiers.ts";
import { INFERENCE_AREAS, INFERENCE_BACKEND_SEAMS, INFERENCE_TIERS } from "./tooling/src/floor/shared-facts/inference-tiers.ts";
import { LAZY_LOADERS } from "./tooling/src/floor/shared-facts/lazy-loaders.ts";
import { LICENSE_PACKAGES_ALLOWED, LICENSES_ALLOWED } from "./tooling/src/floor/shared-facts/licenses.ts";
import { GROUPING_DIRS } from "./tooling/src/floor/shared-facts/module-shapes.ts";
import type { PackageLayers } from "./tooling/src/floor/shared-facts/package-layers.ts";
import { CONTRACTS_TIERS, DB_TIERS, UI_AREAS } from "./tooling/src/floor/shared-facts/package-layers.ts";
import type { CakeBand, WorkspacePackage } from "./tooling/src/floor/shared-facts/packages.ts";
import { bridgesOf, PACKAGE_CAKE, REPO_LAYERS } from "./tooling/src/floor/shared-facts/packages.ts";
import { SERVER_ENTRY_LAYERS, SERVER_TIERS } from "./tooling/src/floor/shared-facts/placement.ts";
import { PLUGIN_SURFACE } from "./tooling/src/floor/shared-facts/plugin-surface.ts";
import { BROWSER_TEST_SUFFIXES, TEST_KIND_DEFINITIONS, TEST_KIND_SUFFIXES } from "./tooling/src/floor/testing/test-kinds.ts";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const nodeTestProgram = ts.getParsedCommandLineOfConfigFile(
  fileURLToPath(new URL("./tsconfig.node.json", import.meta.url)),
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic): never => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
    },
  },
);
if (nodeTestProgram === undefined) {
  throw new Error("Cannot read the Node compiler's test population");
}
if (nodeTestProgram.errors.length > 0) {
  throw new Error(nodeTestProgram.errors.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")).join("\n"));
}
const nodeTestRoots = nodeTestProgram.fileNames
  .map((file) => relative(ROOT, file).split(sep).join("/"))
  .filter((file) => /^(?:tests|scripts)\/.*\.(?:ts|mts|cts)$/u.test(file));
if (nodeTestRoots.length === 0) {
  throw new Error("The Node compiler has no test or script roots");
}

const ENTRY_SOURCE = "^packages/server/src/entry/";
// The entry files that own the physical database (Tier-5 invariant 1). Every other entry file, boot steps included,
// takes the inert `DatabaseHandle`, and the domain door it calls opens the query context inside its own persistence.
const ENTRY_DRIVERS = {
  "index.ts": "the process entry point imports the lifecycle",
  "lifecycle.ts": "opens, migrates, optimizes and closes the physical database",
  "boot/index.ts": "the boot barrel the lifecycle reads re-exports the drivers below",
  "boot/migrate.ts": "runs the migrations, backups and integrity check, and resolves the migrations folder through node:module",
  "boot/migrate-data-layout.ts": "opens, snapshots and detaches the legacy database while the data layout moves",
  "boot/report-regex-two-axis.ts": "reads the scripts migration 0020 rewrites, before and after boot/migrate.ts runs it",
  "reset-owner-password.ts": "the operator's owner-password reset opens the database itself, as its own process",
} as const satisfies Readonly<Record<string, string>>;
const ENTRY_DRIVER_PATTERN = `${ENTRY_SOURCE}(?:${Object.keys(ENTRY_DRIVERS)
  .map((path) => RegExp.escape(path))
  .join("|")})$`;
// The only server, db, inference and workbench importers of `node:module`, each with the reason; both call `.resolve` only.
const MODULE_LOADER_RESOLVERS = {
  "^packages/server/src/entry/boot/migrate\\.ts$":
    "physical boot resolves the migrations folder; import.meta.resolve is unsupported under the vitest module runner",
  "^packages/inference/src/backends/agent-sdk/executable\\.ts$": "resolves the agent SDK package's executable path; it loads nothing",
  "^packages/workbench/src/sandbox-preload\\.ts$":
    "takes only syncBuiltinESMExports, so the builtins' ESM views lose the calls the workbench child's preload removes; it loads nothing",
  "^packages/server/src/infra/plugin-host/broker-preload\\.ts$":
    "takes only syncBuiltinESMExports, so the builtins' ESM views lose the calls the plugin broker's preload removes; it loads nothing",
} as const satisfies Readonly<Record<string, string>>;
const KIT = "^packages/kit/src/";
const CONTRACTS = "^packages/contracts/src/";
const DB = "^packages/db/src/";
const CLIENT = "^packages/client/src/";
const UI = "^packages/ui/src/";
const SRV = "^packages/server/src/";
// D117: the one cross-domain import, the workloads door every contributing domain types its WorkloadContribution from.
const D117_WORKLOADS_DOOR = `${SRV}domain/workloads/index\\.ts$`;
const CLIENT_TRPC = `${CLIENT}data/trpc\\.ts$`;
const SERVER_ROOT = "^packages/server/dist/router-types/packages/server/src/index\\.d\\.ts$";
const INFERENCE = "^packages/inference/src/";
// The importer's own module: a grouping area's child directory, or a whole directory area.
const INFERENCE_GROUPING = `(?:${INFERENCE_AREAS.grouping.join("|")})`;
const INFERENCE_MODULE = `${INFERENCE_GROUPING}/[^/]+/|(?:${INFERENCE_AREAS.directory.join("|")})/`;
// What a sibling may import: a module-level door, or a file directly under a grouping area (its own module).
const INFERENCE_DOORS = [
  `${INFERENCE}(?:${INFERENCE_GROUPING}/[^/]+|${INFERENCE_AREAS.directory.join("|")})/index\\.ts$`,
  `${INFERENCE}${INFERENCE_GROUPING}/[^/]+\\.ts$`,
  `${INFERENCE}index\\.ts$`,
];
const WORKBENCH = "^packages/workbench/src/";
const TEST_FILES = `(?:${TEST_KIND_SUFFIXES.map((suffix) => suffix.replaceAll(".", "\\.")).join("|")})$`;
const TEST_BROWSER_SUPPORT = "^tests/support/browser/";
// Tests and their helpers: the importers the test-side door rules judge.
const TEST_TREES = "^tests/";
const DOMAIN_TYPE_CONTRACT = "^tests/server/domain/([^/]+)/.*\\.test-d\\.ts$";
const BROWSER_MOUNT_PATHS = ["^playwright/", "^(tests|scripts)/(?!support/(iso|node)/).*\\.tsx$"];
const BROWSER_TEST_PATHS = [TEST_BROWSER_SUPPORT, ...BROWSER_MOUNT_PATHS];
const BROWSER_TEST_FILES = `(?:${BROWSER_TEST_SUFFIXES.map((suffix) => suffix.replaceAll(".", "\\.")).join("|")})$`;
// Native roots include helpers while preserving the compiler's DOM, E2E and browser-support exclusions.
const NODE_TEST_PATHS = exactPathPattern(nodeTestRoots);
// The whole-tree reachable rules over thousands of test files cost minutes, so each one is split into a direct rule over
// the test files and a reachable rule over the few files a test can enter that the direct rule does not read. The split
// holds only while a test enters nothing outside the sets below, so a closed-imports rule refuses every other entry.
const TEST_SIDE_TREES = "^(?:tests|scripts|playwright)/";
const ROOT_FILE = "^[^/]+$";
const TEST_ISO_WORLD = "^tests/support/iso/";
// Test-side files outside the Node program and the testkit that Node-world files import: each is judged by a reachable rule.
const NODE_TEST_SIDE_FILES = {
  "^tests/e2e/support/modes\\.ts$": "scripts/corpus-fixture.ts loads the e2e project cells to size and select its matrix",
} as const satisfies Readonly<Record<string, string>>;
// Root files a Node suite loads to exercise or read them; `not-to-test` bars each from importing test code.
const ROOT_FILES_TESTS_LOAD = {
  "^\\.dependency-cruiser\\.ts$": "boundary suites cruise this config",
  "^eslint\\.config\\.ts$": "lint-rule suites run this config",
  "^knip\\.ts$": "tooling suites read the entry map",
  "^package\\.json$": "suites read the workspace manifest",
  "^stylelint\\.config\\.ts$": "stylelint suites run this config",
  "^vitest\\.config\\.ts$": "runner suites read the projects",
  "^vitest\\.stryker\\.config\\.ts$": "the mutation overlay suite classifies the projects",
} as const satisfies Readonly<Record<string, string>>;
// Browser-support files a mount imports; a mount may not enter any other test-side file.
const MOUNT_SUPPORT_FILES = {
  "^tests/support/browser/(?:index|ct-door|ct-runtime|ct-isolation)\\.ts$": "the browser testkit door and the CT mount runtime it forwards",
  "^tests/support/browser/(?:ct-data-providers|ct-isolated-subject)\\.tsx$": "the section and isolated-subject mounts stories render through",
  "^tests/support/browser/leaving-cover\\.ts$": "the release event and backdrop the leaving-cover story holds and its specs drive",
  "^tests/support/browser/ct-user-bus\\.tsx$": "the socket and user bus the app root wires, which bus stories mount around their subject",
} as const satisfies Readonly<Record<string, string>>;
// Feature test helpers a story imports; each stays free of Node imports so the story can load it.
const MOUNT_HELPER_FILES = {
  "^tests/client/features/app-shell/surfaces/trail-projection\\.ts$": "values the trail projection story and its spec share",
  "^tests/client/features/app-shell/surfaces/ramp-surfaces\\.ts$":
    "the shell surfaces the ramp elevation fills, which the ramp badge story portals into and its spec reads",
  "^tests/client/features/app-shell/_surface-stories\\.tsx$": "the production shell story the ramp badge story wraps with its badges",
  "^tests/client/components/page-template-cases\\.ts$": "the seed and density matrix the page-template stories mount and their spec reads",
  "^tests/ui/primitives/pixel-scene/pixel-scene-stage\\.ts$": "the stage and actor box the pixel-scene story draws and its spec measures",
  "^tests/ui/primitives/sprite/sprite-story-pack\\.ts$": "the pose table the sprite story plays and its spec reads each row's offset and timing from",
  "^tests/ui/primitives/slider/marks-cases\\.ts$": "the named stops the slider marks story draws and its spec reads in order",
  "^tests/ui/primitives/combobox/suggestions-only-cases\\.ts$":
    "the suggestions and chip values the suggestions-only story holds and its spec presses and reads",
  "^tests/client/components/_described-menu-item-labels\\.ts$": "the command labels the described-menu story authors and its spec presses",
  "^tests/client/components/_entry-list-labels\\.ts$": "the add label the entry-list rebase story authors and its spec finds the button by",
  "^tests/client/components/_form-dialog-labels\\.ts$": "the title the form dialog create story authors and its spec finds the dialog by",
  "^tests/client/components/_notice-labels\\.ts$": "the notice words and control names the notice story authors and its spec locates them by",
  "^tests/client/components/_muted-line-labels\\.ts$": "the line and action label the muted-line story authors and its spec locates them by",
  "^tests/client/components/_role-preset-select-labels\\.ts$": "the picker, arm and preset names the role-preset story authors and its spec locates them by",
  "^tests/client/data/_plugin-frame-src-names\\.ts$": "the button name the plugin frame story authors and its revoke spec presses",
  "^tests/client/lib/use-focus-on-mount-names\\.ts$": "the control and surface names the arrival-focus stories author and their spec reads",
  "^tests/client/features/auth/components/pending-join-fixtures\\.ts$": "the pending-join story's parsed fixtures",
  "^tests/client/features/chat/components/_chat-room-shell-names\\.ts$": "the room name the chat room shell story authors and the pagination suite reads",
  "^tests/client/features/preset/components/_guessed-limits-probe\\.ts$":
    "the navigation probe names the guessed-limits preset story authors and its spec reads the door's request by",
  "^tests/ui/content/theme-scope/contrast-cases\\.ts$": "the tone-mark accents the tone-mark story renders and its spec judges",
  "^tests/ui/primitives/disabled-signal-cases\\.ts$": "the control kinds and states the disabled-signal story renders and its spec reads",
  "^tests/ui/primitives/float-shadow-cases\\.ts$": "the anchored floats and options the float-shadow story mounts and its spec opens and reads",
  "^tests/ui/primitives/list-row/state-attribute-cases\\.ts$": "the selected row title the state-attribute story authors and its spec reads",
  "^tests/ui/primitives/toast/one-alert-names\\.ts$": "the control name and notice title the one-alert story authors and its spec locates them by",
  "^tests/ui/primitives/tooltip/keyboard-focus-names\\.ts$": "the control names and hints the tooltip rail story authors and its focus spec locates them by",
  "^tests/ui/primitives/virtual-list/virtual-list-cases\\.ts$": "the long-list row count the virtual-list stories mount and their spec passes",
} as const satisfies Readonly<Record<string, string>>;
// The only files of a browser package outside `src/` that its `src/` imports; each is judged by a reachable rule.
const BROWSER_PACKAGE_ROOT_FILES = {
  "^packages/client/owner-css-surface\\.ts$": "the generated owner CSS surface the theme field reads",
  "^packages/client/browser-targets\\.ts$": "the browser target list the polyfill entry reads",
} as const satisfies Readonly<Record<string, string>>;
const NODE_TEST_SIDE_PATHS = Object.keys(NODE_TEST_SIDE_FILES);
const ROOT_FILE_PATHS = Object.keys(ROOT_FILES_TESTS_LOAD);
const MOUNT_ENTRY_PATHS = [...Object.keys(MOUNT_SUPPORT_FILES), ...Object.keys(MOUNT_HELPER_FILES)];
const BROWSER_PACKAGE_SRC = "^packages/(?:client|ui|kit|contracts)/src/";
const NODE_BUILTINS = `^(?:node:)?(?:${builtinModules.map((name) => RegExp.escape(name)).join("|")})$`;
const CLIENT_CSS_ENTRY = `${CLIENT}styles/index\\.ts$`;
const CLIENT_SHELL_CSS = `${CLIENT}features/app-shell/surfaces/shell\\.css$`;
const FIXED_SLOTS = "(contract|verbs|persistence|substrate|codec)";
// The fixed slots a subsystem import may start from: every fixed slot but persistence/, which holds queries only.
const MEDIATING_SLOTS = "(contract|verbs|substrate)";
function moduleShapes(pkg: keyof typeof GROUPING_DIRS): { own: string[]; internal: string[] } {
  const root = `packages/${pkg}/src/`;
  const grouping: readonly string[] = GROUPING_DIRS[pkg];
  if (grouping.includes("*")) {
    return { own: [`${root}[^/]+/[^/]+`, `${root}[^/]+`], internal: [`${root}[^/]+/[^/]+/`] };
  }
  if (grouping.length === 0) {
    return { own: [`${root}[^/]+`], internal: [`${root}[^/]+/`] };
  }
  const tier = `(?:${grouping.join("|")})`;
  return {
    own: [`${root}${tier}/[^/]+`, `${root}(?!${tier}/)[^/]+`],
    internal: [`${root}${tier}/[^/]+/`, `${root}(?!${tier}/)[^/]+/`],
  };
}
const SUBPATH_MODULES = (["client", "ui", "server", "db", "contracts", "kit", "inference", "workbench"] as const).map(moduleShapes);
const SUBPATH_IMPORTER = `^(${SUBPATH_MODULES.flatMap(({ own }) => own).join("|")})(?:/|$)`;
const SUBPATH_INTERNALS = `^(?:${SUBPATH_MODULES.flatMap(({ internal }) => internal).join("|")})`;
// Exact leaf imports avoid barrels that widen Worker or DOM-free compiler graphs.
const SUBPATH_LEAF_IMPORTERS = [
  // The observability barrel reaches DB; the permission-model broker cannot probe environment files.
  "packages/server/src/infra/network/contract/egress.ts",
  "packages/server/src/infra/network/egress.ts",
  "packages/server/src/infra/plugin-host/contract/port.ts",
  "packages/server/src/infra/plugin-host/membrane.ts",
  "packages/server/src/infra/plugin-host/port.ts",
  "packages/server/src/infra/plugin-host/process-permission.ts",
  // The shared client barrel reaches React and DOM modules unavailable in these programs.
  "packages/client/src/features/plugin/lib/ui-guest/ui-guest-realm.ts",
  "packages/client/src/features/plugin/lib/ui-guest/ui-guest.worker.ts",
  "packages/client/src/features/chat/lib/message-render-context.ts",
  "packages/client/src/features/credentials/lib/connection-editor-model.ts",
  "packages/client/src/features/credentials/lib/connection-route-scope.ts",
  "packages/client/src/features/credentials/lib/connections-model.ts",
  // The two name leaves a node-side spec reads without the component graph; each takes the knob's name and the provider labels from their own leaves.
  "packages/client/src/features/credentials/lib/credentials-names.ts",
  "packages/client/src/features/preset/lib/preset-names.ts",
  // The buddy words a node-side spec reads; it takes the shared Keep mine name from its own leaf.
  "packages/client/src/features/buddy/lib/fork-copy.ts",
  // Three more name leaves a node-side spec reads; each takes the estimate mark from its own leaf.
  "packages/client/src/forms/editor/bound-fields/macro-field-names.ts",
  "packages/client/src/features/discovery/lib/route-cost.ts",
  "packages/client/src/features/stats/lib/analytics-copy.ts",
  "packages/ui/src/primitives/icons/orb-web.ts",
  // The lib barrel deliberately omits the display pipeline that runs scripts on the calling thread; only the
  // Worker-backed display hook reads it.
  "packages/client/src/features/chat/hooks/use-display-text.ts",
  // The editor preview's read of the same Worker runner.
  "packages/client/src/features/regex/hooks/use-regex-preview.ts",
  // The display row's call shape, a type of the same pipeline the lib barrel omits.
  "packages/client/src/features/chat/lib/display-row.ts",
  // The lib barrel deliberately omits these development-only leaves.
  "packages/client/src/features/app-shell/lib/bug-report-capture.ts",
  "packages/client/src/features/chat/components/message-row.tsx",
  "packages/client/src/dev/agent-handles/index.ts",
  "packages/client/src/dev/agent-buddy/index.ts",
  "packages/client/src/dev/agent-nav/index.ts",
  "packages/client/src/dev/agent-nav/panel-request.ts",
  "packages/client/src/dev/agent-nav/resolve-config-target.ts",
  "packages/client/src/dev/agent-nav/resolve-context-tab.ts",
  "packages/client/src/dev/agent-plugin/index.ts",
  "packages/client/src/dev/agent-plugin/ui.ts",
  "packages/client/src/dev/agent-rpg/index.ts",
  "packages/client/src/dev/agent-seed/index.ts",
  "packages/client/src/dev/agent-seed/retry-attempt.ts",
  // The components barrel omits the ConfirmedAction mint, so only its homes reach it (orb/confirmed-action-mint).
  ...Object.keys(CONFIRMED_ACTION_MINT_HOMES),
].map((path) => `^${path.replaceAll(".", "\\.")}$`);

// The workspace packages a package's source may import, as a path pattern, from its PACKAGE_CAKE row.
const cakeOf = (pkg: WorkspacePackage): string => `^packages/(${[pkg, ...PACKAGE_CAKE[pkg]].join("|")})/`;
// The packages whose test tree mirrors them: a suite under tests/<pkg>/ runs production only from its package's cake.
const MIRRORED_PACKAGES = ["kit", "contracts", "db", "inference", "client", "workbench"] as const satisfies readonly WorkspacePackage[];
const CAKE = Object.fromEntries(MIRRORED_PACKAGES.map((pkg) => [pkg, cakeOf(pkg)]));

// A package's type bridges (PACKAGE_BRIDGES) pass its cake rule, and a second rule refuses a runtime edge over them. A
// files bridge reads by module resolution, so it passes no import.
const typeBridgesOf = (pkg: WorkspacePackage): string[] => Object.entries(bridgesOf(pkg)).flatMap(([target, bridge]) => (bridge.types ? [target] : []));
const PACKAGE_DIRECTION = (Object.keys(PACKAGE_CAKE) as WorkspacePackage[]).flatMap((pkg): IForbiddenRuleType[] => [
  {
    name: `${pkg}-cake`,
    comment: "A workspace package imports only itself and the packages its PACKAGE_CAKE row names (Core-0 §2).",
    severity: "error",
    from: { path: `^packages/${pkg}/` },
    to: { path: "^packages/", pathNot: [cakeOf(pkg), ...typeBridgesOf(pkg).map((bridge) => `^packages/${bridge}/`)] },
  },
  ...typeBridgesOf(pkg).map(
    (bridge): IForbiddenRuleType => ({
      name: `${pkg}-${bridge}-types-only`,
      comment: "A type bridge in PACKAGE_BRIDGES carries types, never a runtime import.",
      severity: "error",
      from: { path: `^packages/${pkg}/` },
      to: { path: `^packages/${bridge}/`, dependencyTypesNot: ["type-only", "type-import"] },
    }),
  ),
]);

// A cake table becomes one rule per band that refuses every band above it, one rule per independent band whose peers
// import no other member, and a placed rule that refuses an import of a child no band names. A member that prefixes
// another band's member (`tests` beside `tests/support`) excludes it.
interface Cake {
  readonly cake: string;
  readonly root: string;
  readonly bands: readonly CakeBand[];
  readonly comment: string;
  readonly severity?: SeverityType;
  readonly fromNot?: string;
  readonly placed?: boolean;
}
const escapeRegex = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const bandLabel = (member: string): string => member.replace(/\.tsx?$/u, "").replaceAll("/", "-");
function cakeRules({ cake, root, bands, comment, severity = "error", fromNot, placed = true }: Cake): IForbiddenRuleType[] {
  const all = bands.flatMap(({ members }) => members);
  const member = (name: string): string => {
    const head = name.includes(".") ? `${escapeRegex(name)}$` : `${escapeRegex(name)}/`;
    const carved = all.filter((other) => other.startsWith(`${name}/`)).map((other) => `${escapeRegex(other.slice(name.length + 1))}/`);
    return carved.length === 0 ? head : `${head}(?!${carved.join("|")})`;
  };
  const anyOf = (names: readonly string[]): string => `${root}(?:${names.map(member).join("|")})`;
  const importers = (names: readonly string[]): IForbiddenRuleType["from"] => ({ path: anyOf(names), ...(fromNot === undefined ? {} : { pathNot: fromNot }) });
  const rules = bands.flatMap(({ members, independent }, index): IForbiddenRuleType[] => {
    const above = bands.slice(index + 1).flatMap((band) => band.members);
    const next = bands[index + 1]?.members[0];
    const label = bandLabel(members[0] ?? "");
    const up: IForbiddenRuleType[] =
      next === undefined
        ? []
        : [{ name: `${cake}-${label}-below-${bandLabel(next)}`, comment, severity, from: importers(members), to: { path: anyOf(above) } }];
    const peers: IForbiddenRuleType[] =
      independent === true && members.length > 1
        ? members.map((own) => ({
            name: `${cake}-${bandLabel(own)}-peer-independent`,
            comment: `${comment} The members of one band are peers and import no other member.`,
            severity,
            from: importers([own]),
            to: { path: anyOf(members.filter((other) => other !== own)) },
          }))
        : [];
    return [...up, ...peers];
  });
  if (!placed) {
    return rules;
  }
  const children = [...new Set(all.map((name) => name.split("/")[0] ?? name))];
  return [
    ...rules,
    {
      name: `${cake}-child-placed`,
      comment: `Every child of the ${cake} root sits in a band of its table, so no edge passes the band rules unjudged.`,
      severity,
      from: {},
      to: { path: `${root}(?!(?:${children.map((name) => (name.includes(".") ? `${escapeRegex(name)}$` : `${escapeRegex(name)}/`)).join("|")}))[^/]+(?:/|$)` },
    },
  ];
}
const layerRules = (cake: string, root: string, { bands, enforced }: PackageLayers, comment: string): IForbiddenRuleType[] =>
  cakeRules({ cake, root, bands, comment, severity: enforced ? "error" : "warn" });

const CAKE_RULES = [
  ...cakeRules({
    cake: "repo",
    root: "^",
    bands: REPO_LAYERS,
    comment: "The repository layers import only layers below them: packages, tooling, the testkit, then the test, script and runner trees.",
    // A testkit self-test is a test file and sits with the tests.
    fromNot: TEST_FILES,
    placed: false,
  }),
  ...cakeRules({
    cake: "server",
    root: SRV,
    bands: [...SERVER_TIERS.map((tier) => ({ members: [tier] })), { members: ["index.ts"] }],
    comment: "A server tier imports only the tiers below it in SERVER_TIERS (Core-0 §3, D367); the root index.ts is the AppRouter type bridge.",
  }),
  ...cakeRules({
    cake: "entry",
    root: ENTRY_SOURCE,
    bands: SERVER_ENTRY_LAYERS,
    comment: "The composition root's layers import only layers below them in SERVER_ENTRY_LAYERS; the registrars never read compose or a root file above them.",
  }),
  ...cakeRules({
    cake: "inference-backends",
    root: `${INFERENCE}backends/`,
    bands: INFERENCE_BACKEND_SEAMS,
    comment: "A backends seam imports only the seams below it in INFERENCE_BACKEND_SEAMS; the wires share only the pure seams (Tier-3b §11).",
  }),
  ...layerRules("ui", UI, UI_AREAS, "A ui area imports only the areas below it in UI_AREAS; the groups are peers."),
  ...layerRules("contracts", CONTRACTS, CONTRACTS_TIERS, "A contracts module imports only the modules below it in CONTRACTS_TIERS (Core-0 §2)."),
  ...layerRules("db", DB, DB_TIERS, "A db layer imports only the layers below it in DB_TIERS."),
];

// One folder-cycle rule per area of CYCLE_AREAS; a file cycle is no-circular's.
const FOLDER_CYCLE_RULES = Object.entries(CYCLE_AREAS).map(
  ([area, path]): IForbiddenRuleType => ({
    name: `folder-cycle-${area}`,
    comment: "A folder cycle names no owner for the shared half.",
    severity: "error",
    scope: "folder",
    from: { path },
    to: { path, circular: true },
  }),
);

// A folder at a ruled level depends only on folders at least as stable as itself (INSTABILITY_LEVELS).
const INSTABILITY_RULES = Object.entries(INSTABILITY_LEVELS).map(
  ([level, path]): IForbiddenRuleType => ({
    name: `instability-${level}`,
    comment: "A folder at a ruled level depends only on folders at least as stable as itself.",
    severity: "error",
    scope: "folder",
    from: { path },
    to: { path, moreUnstable: true },
  }),
);

const SOURCE_ROOTS = "^packages/[^/]+/src/";
const LICENSE_ID = `(?:${LICENSES_ALLOWED.map(escapeRegex).join("|")})`;
const NATIVE_CHECKS = [
  {
    name: "no-own-ancestor-door",
    comment: "A package file enters its own module and package by file, never through an ancestor door that re-exports it.",
    severity: "error",
    from: { path: SOURCE_ROOTS },
    to: { path: "/index\\.tsx?$", ancestor: true },
  },
  {
    name: "dynamic-import-named-loaders",
    comment: "A lazy edge hides from every rule that reads static imports, so only a file LAZY_LOADERS names, with its reason, loads with import().",
    severity: "error",
    from: { path: SOURCE_ROOTS, pathNot: Object.keys(LAZY_LOADERS).map((path) => `^${escapeRegex(path)}$`) },
    to: { dynamic: true },
  },
  {
    name: "npm-license-allowed",
    comment: "A shipped package runs npm code only under a license LICENSES_ALLOWED names, or from a package LICENSE_PACKAGES_ALLOWED names with its reason.",
    severity: "error",
    from: { path: "^packages/" },
    to: {
      dependencyTypes: ["npm", "npm-peer", "npm-optional"],
      licenseNot: `^\\(?${LICENSE_ID}(?: (?:OR|AND) ${LICENSE_ID})?\\)?$`,
      pathNot: Object.keys(LICENSE_PACKAGES_ALLOWED).map((name) => `(?:^|/)node_modules/${escapeRegex(name)}/`),
    },
  },
] satisfies IForbiddenRuleType[];

// A layer rule before it becomes a forbidden rule: the importer path, the paths it may not import, and whether a
// type-only import is allowed.
interface LayerRow {
  readonly name: string;
  readonly from: string;
  readonly to: string | string[];
  readonly comment?: string;
  readonly allowTypeOnly?: boolean;
}

// One rule per inference area below the top: it refuses every area above it, read from INFERENCE_TIERS.
const INFERENCE_TIER_RULES = INFERENCE_TIERS.flatMap((tier, index): LayerRow[] => {
  const above = INFERENCE_TIERS.slice(0, index).map(({ area }) => area);
  const nearest = above.at(-1);
  return nearest === undefined
    ? []
    : [
        {
          name: `inference-${tier.area}-below-${nearest}`,
          ...("comment" in tier ? { comment: tier.comment } : {}),
          from: `${INFERENCE}${tier.area}/`,
          to: `${INFERENCE}(${above.join("|")})/`,
        },
      ];
});

const LAYER_ROWS: LayerRow[] = [
  { name: "client-lib-floor", from: "^packages/client/src/lib/", to: "^packages/client/src/(state|data|forms|features|routes)/" },
  { name: "client-state-below-data", from: "^packages/client/src/state/", to: "^packages/client/src/(data|forms|features|routes)/" },
  { name: "client-data-direction", from: "^packages/client/src/data/", to: "^packages/client/src/(forms|components|features|routes)/" },
  {
    name: "client-forms-direction",
    from: "^packages/client/src/forms/",
    to: "^packages/client/src/(data|components|features|routes)/",
    allowTypeOnly: true,
    comment: "Forms receive save operations by injection; features bind mutations at composition.",
  },
  { name: "client-features-below-routes", from: "^packages/client/src/features/", to: ["^packages/client/src/routes/", "^packages/client/src/main\\.tsx$"] },
  {
    name: "client-components-tier",
    from: "^packages/client/src/components/",
    to: ["^packages/client/src/features/", "^packages/client/src/routes/", "^packages/client/src/main\\.tsx$"],
  },
  { name: "client-lib-below-components", from: "^packages/client/src/lib/", to: "^packages/client/src/components/" },
  { name: "client-state-below-components", from: "^packages/client/src/state/", to: "^packages/client/src/components/" },
  ...INFERENCE_TIER_RULES,
  {
    name: "unwired-engine-below-scans-and-questions",
    from: "^tooling/src/unwired/engine/",
    to: "^tooling/src/unwired/(scans|questions)/",
    comment: "D357: every scan and question reads the one build the engine makes; the engine reads none of them.",
  },
];
const LAYER_DIRECTION = LAYER_ROWS.map(
  ({ name, from, to, allowTypeOnly, comment }): IForbiddenRuleType => ({
    name,
    severity: "error",
    ...(comment === undefined ? {} : { comment }),
    from: { path: from },
    to: { path: to, ...(allowTypeOnly ? { dependencyTypesNot: ["type-only"] } : {}) },
  }),
);

// The markdown render that keeps raw HTML unsanitized feeds only a frame document (D354); any other importer could
// put its output in the main document.
const UI_FRAME_MARKDOWN_FRAME_ONLY: IForbiddenRuleType = {
  name: "ui-frame-markdown-frame-only",
  severity: "error",
  // The test renders the frame lift in node: the one production importer builds its document only in a mounted effect
  // behind the card-frame mint, so no node test can reach the lift through it.
  from: {
    pathNot: [
      "^packages/ui/src/markdown/frame/",
      "^packages/client/src/features/chat/components/reply-frame\\.tsx$",
      "^tests/ui/markdown/frame-lift\\.dom\\.test\\.ts$",
    ],
  },
  to: { path: "^packages/ui/src/markdown/frame/" },
};

const UI_SATELLITE_OWNERS = [
  { name: "charts", libraries: "echarts|echarts-for-react", owners: ["charts/"] },
  { name: "virtual", libraries: "@tanstack/react-virtual|@tanstack/virtual-core", owners: ["primitives/(virtual-list|message-list|media-grid)/"] },
  { name: "code-editor", libraries: "codemirror|@codemirror", owners: ["code-editor/"] },
  { name: "markdown", libraries: "streamdown|remark|remark-gfm|remark-math|strip-markdown|shiki|@shikijs", owners: ["markdown/"] },
  { name: "command", libraries: "cmdk", owners: ["primitives/command/"] },
  { name: "sortable", libraries: "@dnd-kit", owners: ["primitives/sortable/"] },
  { name: "diff", libraries: "diff", owners: ["diff/"] },
  { name: "icons", libraries: "lucide-react", owners: ["primitives/icons/"] },
  { name: "search", libraries: "minisearch", owners: ["primitives/macro-textarea/", "fuzzy-search/"] },
].map(
  ({ name, libraries, owners }): IForbiddenRuleType => ({
    name: `ui-satellite-seals-${name}`,
    severity: "error",
    from: { path: UI, pathNot: owners.map((owner) => `${UI}${owner}`) },
    to: { path: `node_modules/(${libraries})/` },
  }),
);

// The files the Playwright runner and its workers load: every config, the global setups outside tests/e2e, and every
// tests/e2e file that is not a vitest suite. Playwright starts each webServer over the runner's environment.
const PLAYWRIGHT_RUNNER_FILES = [
  "^playwright[^/]*\\.config\\.ts$",
  "^tooling/src/floor/testing/(?:run-temp-root-setup|working-tree-guard)\\.ts$",
  "^tests/e2e/",
];
const E2E_VITEST_SUITES = `(?:${TEST_KIND_DEFINITIONS.filter(({ family }) => family !== "e2e")
  .map(({ suffix }) => suffix.replaceAll(".", "\\."))
  .join("|")})$`;
// Child processes the env suites spawn to load the server env module itself, each in a process of its own.
const TESTKIT_ENV_LOADER_CHILDREN = ["^tests/support/node/host-env-child\\.ts$", "^tests/support/node/env-file-child\\.ts$"];
// The rows door and the tier behind it.
const ROWS_TIER = "^tests/support/node/factories/rows(\\.ts$|/)";
// The only testkit files that may import ROWS_TIER; each line says why its rows cannot come from a verb.
const ROWS_IMPORTERS = [
  "^tests/support/node/factories/rows(\\.ts$|/)", // the tier composes its own captures and twins
  "\\.test(-d)?\\.ts$", // testkit self-tests prove a seed or capture stored what it claims
  // Corpus publication producers: the fixture CT and snap consumers replay is a snapshot of the rows each producer's
  // production pass left, so each calls a rows-tier capture or twin; corpus-actors.ts holds their door seeds and is not here.
  "^tests/support/node/corpus\\.ts$", // also the capsule's pre-boot idle check on a copied private db
  "^tests/support/node/corpus-seed\\.ts$",
  "^tests/support/node/corpus-chat-lifecycle\\.ts$",
  "^tests/support/node/corpus-connection\\.ts$",
  "^tests/support/node/corpus-databank\\.ts$",
  "^tests/support/node/corpus-image-variants\\.ts$",
  "^tests/support/node/corpus-imagery\\.ts$",
  "^tests/support/node/corpus-knowledge\\.ts$",
  "^tests/support/node/corpus-knowledge-images\\.ts$",
  "^tests/support/node/corpus-knowledge-variants\\.ts$",
  "^tests/support/node/corpus-library-views\\.ts$",
  "^tests/support/node/corpus-notifications\\.ts$",
  "^tests/support/node/corpus-oidc\\.ts$",
  "^tests/support/node/corpus-plugin\\.ts$",
  "^tests/support/node/corpus-plugin-host\\.ts$",
  "^tests/support/node/corpus-plugin-http\\.ts$",
  "^tests/support/node/corpus-plugin-outputs\\.ts$",
  "^tests/support/node/corpus-refinery\\.ts$",
  "^tests/support/node/corpus-rpg\\.ts$",
  "^tests/support/node/corpus-rpg-members\\.ts$",
  "^tests/support/node/corpus-rpg-provider\\.ts$",
  "^tests/support/node/corpus-rpg-recursion\\.ts$",
  "^tests/support/node/corpus-rpg-rounds\\.ts$",
  "^tests/support/node/corpus-rpg-schedules\\.ts$",
  "^tests/support/node/corpus-sdk-sessions\\.ts$",
  "^tests/support/node/corpus-search\\.ts$",
  "^tests/support/node/corpus-stats-settings\\.ts$",
];

// A server suite's directory names its subject: tests/server/<tier>/<name>/ tests that module, and a file directly
// under tests/server/<tier>/ (every entry suite included) tests that tier. Its runtime reach to any other module goes
// through the composed root; a type-only import of another door stays legal for a suite. Primitives are the server's pure floor, the Node twin of @orb/kit, so every suite may call them.
const SERVER_TEST_TIERS = `(?:${SERVER_TIERS.join("|")})`;
const SERVER_TEST_OWN_MODULE = `^tests/server/((?!entry/)${SERVER_TEST_TIERS})/([^/]+)/`;
const SERVER_TEST_OWN_TIER = `^tests/server/(entry(?=/)|${SERVER_TEST_TIERS}(?=/[^/]+$))/`;
const SERVER_TEST_PRIMITIVES = `${SRV}primitives/`;
// The file each subpath of a package's exports map names; a types-only conditional entry is no source door.
function exportedDoors(pkg: string, exports: Readonly<Record<string, unknown>>): string[] {
  return Object.values(exports)
    .filter((target) => typeof target === "string")
    .map((target) => target.replace(/^\.\//u, `packages/${pkg}/`));
}
// A domain's codec door (D376): the one file another domain, or a suite, may import from that domain's pure codec.
const CODEC_DOOR = `${SRV}domain/[^/]+/codec/index\\.ts$`;
// Every server door: a module's index.ts, each ports file (a module of its own under the ports grouping directory, D367),
// and each subpath the package's exports map declares.
const SERVER_DOORS = [`${SRV}[^/]+/[^/]+/index\\.ts$`, `${SRV}ports/[^/]+\\.ts$`, exactPathPattern(exportedDoors("server", serverPackage.exports))];
// The production files a suite may import directly for a Spine-Testing §9 import: a constant, limit, id, error class
// or pure rule that production executes, or a class or function its own module's unit suite drives directly when no
// door runs the behavior it pins. A door forwards only what production consumes through it, so `pnpm knip:prod`
// fails a door forward whose only importers are tests; the suite reads the symbol from its owning file here instead.
// One entry per owning file, naming its symbols. The compile-time registries knip.ts trusts are read here too.
// A suite of another module still needs its reach line below.
const TEST_CONSTANT_HOMES = {
  "packages/client/src/data/query-state-copy.ts": "QUERY_WAITING_LINE and queryFailedLabel: the words of a read with no data",
  "packages/server/src/entry/http/security-headers.ts": "OWN_POLICY_ROUTES: the own-policy route registration, one suite case per member",
  "packages/server/src/entry/http/plugin-frame.ts": "PLUGIN_FRAME_CSP and PLUGIN_FRAME_ASSET_CSP: the policies the plugin frame routes write",
  "packages/server/src/entry/http/card-frame.ts": "CARD_FRAME_FLOOR_CSP: the policy the card frame serves a document with no character under",
  "packages/server/src/entry/http/frame-handle-store.ts":
    "CARD_FRAME_CEILINGS and FRAME_HANDLE_TTL_MS: the card store's ceilings and lifetime, which the ceiling suite sizes its fills and expiries by",
  "packages/server/src/domain/character/contract/errors.ts": "CharacterNotFoundError: the refusal class greeting suites assert",
  "packages/inference/src/backends/agent-sdk/translate.ts":
    "MCP_NAMESPACE, MCP_SERVER_VERSION, TERMINAL_MCP_NAMESPACE and PROMPT_BOUNDARY_SENTINEL: the in-process tool servers' names and version the SDK handshake and turn suites assert, the prefix a mounted tool's name carries, and the sentinel a system prompt half is stripped of; COWORK_DENYLIST: the runtime tools every spawn denies, which the vendor-literal conformance suite finds in the bundled runtime",
  "packages/inference/src/backends/agent-sdk/session/store.ts":
    "MAX_SEED_SALT and SESSION_PERSIST_FAILED_MESSAGE: the salted ids a seed walks before its turn runs fresh, which the salt ceiling suite sizes its returns to the seed by, and the warn line a refused session entry insert leaves, which the persist-failure suite reads back",
  "packages/inference/src/backends/agent-sdk/catalog-copy.ts":
    "DISCOVERY_TIMEOUT_MS, INTERRUPT_TIMEOUT_MS, the step names and the timed-out and teardown words: the windows and lines the model listing's deadline suite fires and reads back",
  "packages/inference/src/resolve/route-address.ts":
    "routeAddress: the resolver's one narrowing of a folded route to its wire address, which the testkit's resolved-connection fixtures run so a fixture cannot pair a wire with an api or URL the resolver refuses",
  "packages/inference/src/roles/document-upload.ts":
    "UPLOAD_DEADLINE_MS: the window a document upload with no answer is cut at, which the upload suite fires by its length",
  "packages/inference/src/backends/agent-sdk/wire-read-copy.ts":
    "MALFORMED_EXTERNAL_MESSAGE and initFrameMissingMessage: the words the agent-sdk wire reader refuses a malformed external message and a shapeless init frame with",
  "packages/inference/src/backends/agent-sdk/seed-copy.ts":
    "AGENT_ROW_LABEL_COPY, DROPPED_PART_COPY, DROPPED_FILE_COPY, DROPPED_MEDIA_COPY, EMPTY_TOOL_RESULT_COPY and GREETING_USER_COPY: the words a session seed gives a row the runtime cannot take as a native block, which the seed suite asserts frame by frame",
  "packages/inference/src/backends/agent-sdk/turn-failure-copy.ts":
    "turnFailedLabel and futileRetryMessage: the words a failed agent-sdk turn carries when the runtime wrote none, which the turn-failure suite asserts",
  "packages/server/src/domain/connection/contract/stored-copy.ts":
    "STORED_CONNECTION_UNREADABLE_MESSAGE: the words a corrupt stored connection row refuses a read with",
  "packages/server/src/domain/connection/verbs/resolve.ts":
    "PRESET_AXIS_REFUSED_EVENT: the log event a preset preview writes for each axis the planner refuses, which the preview suite reads back",
  "packages/server/src/transport/trpc/fault-copy.ts": "UNCLASSIFIED_FAULT_MESSAGE: the words the error formatter sends for every unclassified throw",
  "packages/server/src/domain/imagery/substrate/size.ts": "SIZE_PRESETS: the dimensions a size preset puts on the provider request",
  "packages/server/src/domain/chat/contract/errors.ts":
    "CHAT_OP_CODES, ChatNotFoundError and PROMPT_TRANSFORM_MEMBER_REFUSAL_COPY: the refusal codes, class and member words chat suites assert",
  "packages/server/src/domain/chat/persistence/import-landing.ts":
    "LANDING_STAGE_ROWS and LANDING_STAGE_CHARS: the rows and text one import landing stage commits, which landing suites size a room of several stages by",
  "packages/server/src/domain/stats/persistence/rebuild-from-canon.ts":
    "CHUNK: the rows one rebuild page reads, which the rebuild yield suite sizes a library of several pages by",
  "packages/server/src/domain/automation/contract/analysis.ts":
    "ANALYSIS_PROTECT_TAIL: the newest rows a durable-write analysis route stays behind, which the lore route suite sizes its smallest settled span by",
  // No automation door exposes the per-event resolver; the offered-trigger suite drives it directly through this file.
  "packages/server/src/domain/automation/substrate/fact-resolver.ts":
    "resolveTrigger: the taxonomy filter and cascade-depth builder every offered trigger resolves through",
  "packages/server/src/domain/admin/contract/errors.ts": "ADMIN_OP_CODES: the refusal codes admin and sessions suites assert",
  "packages/server/src/domain/buddy/contract/errors.ts": "BUDDY_OP_CODES: the switch-off refusal the buddy hatch suite asserts",
  // The rpg room-scope terms: every verb and turn hook takes its game and its claim from one chat, so no production path
  // hands a door one room's claim with another room's game or variant, and the claimed-room suite drives the doors here.
  "packages/server/src/domain/rpg/persistence/checkpoints.ts":
    "insertCheckpoint: drives the room-scope term no production path can reach with a mismatched pair",
  "packages/server/src/domain/rpg/persistence/games.ts": "updateGame: drives the room-scope term no production path can reach with a mismatched pair",
  "packages/server/src/domain/rpg/persistence/journal.ts":
    "insertJournalEntry, updateJournalEntry and deleteJournalEntry: drive the room-scope term no production path can reach with a mismatched pair",
  "packages/server/src/domain/rpg/persistence/sheets.ts": "upsertSheet: drives the room-scope term no production path can reach with a mismatched pair",
  "packages/server/src/domain/rpg/persistence/snapshots.ts":
    "writeHandSnapshot, updateSnapshotState, writeStagedSnapshotAndJournal and commitSnapshotForVariant: drive the room-scope term no production path can reach with a mismatched pair",
  "packages/server/src/domain/rpg/persistence/turn-tool-calls.ts":
    "recordTurnToolCalls: drives the room-scope term no production path can reach with a mismatched pair",
  "packages/server/src/domain/rpg/substrate/default-state.ts": "defaultSnapshotState: the born state the room-scope cases write through the snapshot doors",
  "packages/server/src/domain/buddy/contract/loop.ts":
    "BUDDY_FAILED_CHECKS_MAX and SMALL_WINDOW_TOKENS: the run of failed checks that ends a build, and the size small-window starts below; clipToolResult, storedToolResult, TOOL_RESULT_CHARS_MAX, clipNote, verbatimRefusal, unrunRefusal and failedChecksReason: the tool-result clip and verbatim store the bounds property drives at the cap, and the sentences the build suite asserts",
  // No door runs the settings-tools registration check: it refuses before a tool exists, so the suite forces it here.
  "packages/server/src/domain/buddy/verbs/expert-tools.ts":
    "requireSettingsPlaced: the catalog placement assertion registration runs, which the expert-tools suite forces with a phantom setting",
  "packages/server/src/domain/buddy/contract/workspace.ts":
    "BuddySnapshotNode: the node shape the snapshot-graph arbitrary generates and the closure and fork properties walk",
  // The unanswered-ask walk, and the record its cases hand it: no door lets a suite write a page of compactions between
  // a step and its answers, or read the build row a crashed run leaves.
  "packages/server/src/domain/buddy/persistence/loop.ts":
    "sessionAsks and appendLoopEntries: the unanswered-ask walk, and the hand-built record its paging, closing and abandoned-end cases read",
  "packages/server/src/domain/buddy/persistence/builds.ts": "selectBuild: the build row a crashed or cancelled run leaves, which the end cases assert",
  // The branch-delete race: no verb lets a suite delete a session between a run's last snapshot write and its commit,
  // so the commit's own guard is driven against a branch the owner no longer holds.
  "packages/server/src/domain/buddy/persistence/workspace.ts":
    "commitSnapshots: the commit's branch guard, which a suite drives after deleting the branch a run still names",
  "packages/server/src/domain/buddy/substrate/memory.ts":
    "BUDDY_MEMORY_IDLE_MS and BUDDY_MEMORY_UNUSED_WINDOW_MS: the idle wait and the unused window the buddy memory suite drives the clock across",
  "packages/server/src/domain/buddy/substrate/prompt.ts":
    "BATCH_NUDGE_LINE, COMPACTION_INSTRUCTION and RESTATE_LINE: the rows the buddy loop suite finds at the end of a sent copy",
  "packages/server/src/domain/buddy/substrate/soul.ts": "soulLine and soulRequest: the soul line's cut and the request the soul suite reads back from the wire",
  "packages/server/src/domain/buddy/substrate/side-turn.ts":
    "runSideTurn and sideTurnReplyOf: the one structured side turn and the one-item reply read from it, whose bounded retry, appended correction and summed usage the door suite drives with scripted attempts, and whose absent item the suite forces to a throw",
  "packages/server/src/domain/buddy/substrate/serial-calls.ts":
    "serialCalls: the one-at-a-time wrapper whose chain a rejecting call must not stall, which the suite holds open at a gate",
  "packages/server/src/domain/buddy/substrate/reactions.ts":
    "reactionPool, poolLine and reactionHappened: the pool a reaction draws from, the pick its key makes, and the sentence an event tells the model, which the pool suite drives one mood, stat and pack at a time",
  "packages/server/src/domain/buddy/substrate/history-diff.ts":
    "firstParentLine, countFileChanges and snapshotFileDiffs: the pure half of a session's history, whose line, counts and per-file text the unit suite drives with built maps",
  "packages/server/src/domain/buddy/substrate/reaction-pools.ts":
    "REACTION_LINES and HELD_LINES: the reaction pools, whose size, spread and line cap the pool suite checks; AWAY_STORIES: the stories the away suite finds a return tells",
  "packages/server/src/domain/buddy/substrate/companion.ts":
    "voiceText, VOICE_SHOW_NOT_TELL, VOICE_FORM_OPENING, voiceNameLine and voicePersonalityLine: the buddy's voice block and its lines, which the voice suites drive one companion field at a time",
  "packages/server/src/domain/buddy/substrate/context.ts":
    "visibleEntries, sendCopy and contextSizeOf: the pure copy and context-size rules their property suites drive over a generated record and generated models",
  "packages/server/src/domain/buddy/substrate/portability.ts":
    "snapshotClosure and sessionPartRefusal: the closure order and the crafted-cycle refusal the snapshot-graph property drives",
  "packages/server/src/domain/buddy/substrate/fork.ts":
    "forkHistory: the head's closure and the newest import nothing follows, which the snapshot-graph property compares against the closure",
  // The hatch run's measuring stages: the hatch suite drives each on sprites drawn in code, because the run's door
  // reaches them only behind paid image calls and cannot hand a stage a crafted sheet.
  "packages/server/src/domain/buddy/substrate/hatch/raster.ts":
    "Rgba, blankRgba, cropRgba, flipRgba, maskBox, pasteRgba, resizeRgba and visibleMask: the pixel buffer the hatch suites draw sprites into and measure",
  "packages/server/src/domain/buddy/substrate/hatch/matte.ts":
    "chooseKey, chromaMatte, clampAlpha, HatchSheetError, keyTintedPixels and matteSheet: the hatch matte",
  "packages/server/src/domain/buddy/substrate/hatch/lines.ts": "removeGuideLines: the hatch guide-line eraser",
  "packages/server/src/domain/buddy/substrate/hatch/layout.ts": "chooseLayout and sheetLayout: the hatch sheet grid per frame count",
  "packages/server/src/domain/buddy/substrate/hatch/poses.ts": "cutPoses: the hatch pose split",
  "packages/server/src/domain/buddy/substrate/hatch/register.ts": "CELL_PADDING, mirrorFrames and registerRow: hatch row registration",
  "packages/server/src/domain/buddy/substrate/hatch/atlas.ts": "packAtlas and validateAtlas: the hatch packer and its validation",
  "packages/server/src/domain/buddy/substrate/hatch/pipeline.ts":
    "packHatchRun and rowLayout: the whole measuring run, and the grid and size a row is drawn on, which the run suite's image edge draws to",
  "packages/server/src/domain/buddy/substrate/hatch/prompts.ts":
    "canonicalPrompt and rowPrompt: the two instructions a run sends, which the prompt suite holds to the pack's own look",
  "packages/server/src/domain/buddy/verbs/hatch-run.ts":
    "HATCH_LOCK_FORMAT_NAME: the response format the lock draft names, which the run suite's model edge answers",
  // A build's end raises a reaction whose sentence must be the host's own; the reaction suite asserts it on the
  // wire, and no buddy door exports the mapping from an end to its event and why.
  "packages/server/src/domain/buddy/verbs/loop.ts":
    "buildEndWhy and buildDetail: the event a build's end raises and the sentence it tells the familiar's model, which the reaction suite asserts",
  "packages/server/src/domain/sessions/contract/results.ts": "INSERT_MISS_EVENTS: the security events an agent-handle login must raise and must not raise",
  "packages/inference/src/contract/abort-wait.ts":
    "RESOLUTION_ABORTED_MESSAGE: the refusal a cancelled connection resolve throws, which tells it from a later call's abort",
  "packages/server/src/domain/credentials/contract/errors.ts": "CREDENTIALS_OP_CODES: the refusal codes credentials suites assert",
  "packages/server/src/domain/settings/contract/errors.ts": "SETTINGS_OP_CODES: the refusal codes settings suites assert",
  "packages/server/src/domain/settings/contract/keys.ts":
    "APP_SETTINGS_KEY: the settings row the app override lives in, which the whole-blob guard suite plants a newer build's blob into",
  "packages/client/src/features/credentials/lib/connections-copy.ts": "ADD_CONNECTION_NAME: the add-connection button's name",
  "packages/client/src/features/credentials/lib/credentials-names.ts": "SAVED_KEYS_EMPTY_TITLE and SAVED_KEYS_EMPTY_DESCRIPTION: the Saved keys empty state",
  "packages/client/src/features/credentials/lib/sampler-grid-names.ts":
    "SAMPLER_FIELD_LABELS, SAMPLER_GRID_TITLE and samplerEditName: the sampler grid's field labels, title and edit names, which the grid suite reads back",
  "packages/client/src/lib/body-key-owner-names.ts":
    "sentAsTakenText: the refusal a sent-as editor shows for a key another owner holds, which the deck suite reads back",
  "packages/client/src/features/preset/lib/sent-as-names.ts":
    "SENT_AS_FIELD_LABELS, WHOLE_CONTEXT_LABEL, sentAsChangeName, sentAsLine, sentAsSaveName and wholeContextName: the words of a slider's sent-as line and its editor, which the deck suite reads back",
  "packages/client/src/features/rpg/lib/rpg-names.ts":
    "RPG_CONTEXT_TAB_LABELS and the Game tab tracker row names: the game tabs e2e opens and the tracker controls the chat suite measures",
  "packages/client/src/features/rpg/lib/journal-labels.ts":
    "JOURNAL_TYPE_LABELS: the words a journal entry's kind picker offers, which the kind-edit suite picks by",
  "packages/client/src/features/chat/lib/plugin-rewrite-copy.ts":
    "pluginRewriteLine: the note a row carries when a plugin's display transform rewrote its text",
  "packages/client/src/features/rpg/lib/context-layout.ts":
    "SATELLITES_TO_BODY_FONT_SCALE: the font scale at which the satellite row and date line leave the Waystone band",
  "packages/client/src/features/character/lib/greeting-copy.ts":
    "the greeting strip's control names: the add and remove buttons and the numbered greeting label",
  "packages/server/src/foundation/data-layout/contract.ts": "the data-layout slot key constants: the env keys that override one slot each",
  "packages/server/src/domain/chat/contract/metadata.ts": "TOOL_RECURSE_LIMIT_DEFAULT: the default the corpus writes back",
  "packages/server/src/domain/chat/engine/provider-wait.ts":
    "PROVIDER_WAIT_NOTICE_MS: the first-token delay the provider-wait suite holds a turn just short of and just past",
  "packages/server/src/domain/chat/persistence/participants-read.ts": "loadPresentRole: the production role read the authority suite compares against",
  "packages/server/src/domain/search/substrate/instructions.ts":
    "SCOPE_INSTRUCTIONS: the per-scope retrieval and rerank instructions the image search suite reads the request prefix against",
  "packages/server/src/domain/search/persistence/nearest.ts":
    "nearestCharacters: the D20 owner predicate, reached with no generation because every door passes one and a generation already hashes its owner",
  "packages/server/src/domain/assets/substrate/portable-asset-file.ts":
    "buildPortableAssetFilename and hashAssetBytes: the bundle filename codec the restore suite names a forged asset file with",
  "packages/server/src/entry/boot/disclaimer.ts": "BOOT_DISCLAIMER_TOPICS: the topic order the disclaimer block follows",
  "packages/server/src/infra/network/contract/egress.ts": "SSRF_BLOCKED: the mark every connect-time firewall refusal opens with",
  "packages/server/src/entry/boot/migrate-data-layout.ts": "DataLayoutRefusal: the refusal class and reason the layout migration suite asserts",
  "packages/server/src/domain/refinery/substrate/stage-resolution.ts":
    "REFINERY_RESPONSE_FORMATS: the wire schema names the scripted peer answers each refinery stage under",
  "packages/server/src/domain/plugin/contract/errors.ts": "PluginNotFoundError: the refusal class plugin seed cases assert",
  "packages/server/src/domain/plugin/substrate/plugin-macros.ts": "pluginMacroName: the token rule for a plugin's registered macro",
  "packages/server/src/domain/plugin/substrate/snippet-gate.ts": "SNIPPET_CONCURRENCY_PER_USER: the admission ceiling a release case must exceed",
  "packages/server/src/domain/plugin/substrate/surface-state.ts": "PLUGIN_SURFACE_STATE_MAX_KEYS: the key cap a refusal case must fill",
  "packages/server/src/domain/chat/substrate/reaction-note.ts":
    "reactionNote: the attribution note a reaction writes, which a frame override must collide with",
  "packages/server/src/domain/chat/contract/results.ts":
    "TurnRequest, TurnEconomics and TurnStreamChunk: the turn shapes the bridge suite builds a request from and asserts the final chunk of, which the chat door does not forward",
  "packages/server/src/domain/chat/engine/pipeline.ts":
    "aggregateEconomics: the per-leg economics fold its unit suite drives directly, which the chat door does not forward",
  "packages/server/src/domain/chat/persistence/canon-write.ts":
    "appendVariantStatements: the canon writer's variant statements its persistence suite commits against the real sidecar column",
  "packages/server/src/domain/chat/substrate/wire-history.ts":
    "shapeConvertFit and buildWireHistory: the fit whose count mechanism its suite asserts, which no chat door shows",
  "packages/server/src/domain/chat/context.ts":
    "chatAssemblyOps: the SHAPE pass, the room and the fit's cost rule the fit suite hands the fit, as the composition root hands them to the turn pipeline",
  "packages/server/src/domain/discovery/substrate/hub-math.ts":
    "computeGroupHubs and HUB_YIELD_WORK_BUDGET: the hub math whose yield budget and cancellation the suite holds it to",
  "packages/server/src/domain/discovery/themes/name-prompt.ts": "THEME_NAME_KEYWORDS_LEAD: the lead the scripted provider recognises a naming request by",
  "packages/server/src/domain/rpg/contract/op-codes.ts": "RPG_OP_CODES: the refusal codes rpg suites assert",
  "packages/server/src/domain/preset/constants.ts":
    "SYSTEM_DEFAULT_PRESET_ID, SYSTEM_DEFAULT_PRESET_KIND and SYSTEM_DEFAULT_PRESET_NAME: the system preset's identity",
  "packages/server/src/domain/settings/constants.ts": "RETIRED_SEED_THEME_IDS, THEME_HEARTH_ID and THEME_MOCHA_ID: the seeded theme ids",
  "packages/server/src/domain/settings/substrate/seed-themes.ts": "SEED_THEMES: the seeded theme table",
  "packages/server/src/domain/settings/substrate/merge.ts":
    "deepMergePlain: the section-patch merge whose tagged-value replacement its unit suite drives directly, which the settings door does not forward",
  "packages/server/src/domain/rpg/substrate/merge.ts":
    "applyLockedPatch: the lock-honoring snapshot merge whose own-key reads its unit suite drives directly, which the rpg door does not forward",
  "packages/server/src/domain/rpg/substrate/extraction.ts":
    "constrainExtractionSchema, isUsableToolCall, recordToolCalls, salvagePopulate, strippedToolCallKeys, RPG_TOOL_ROUND_TOOL_NAMES and RPG_NO_CHANGES_TOOL: the extraction engine its unit suites drive directly, and the tool-round names the chat engine, imagery and state-round suites type their scripted rounds by, which the rpg door does not forward",
  "packages/server/src/domain/rpg/substrate/extraction-prompt.ts":
    "buildToolRoundWireTools, buildStructuredRoundTools, withStateToolExamples and composePlaneTeaching: the state-round write surfaces their unit and planner suites build directly, which the rpg door does not forward",
  "packages/server/src/domain/rpg/substrate/structured-patch.ts":
    "patchChangesToToolCalls and stateRoundPatchSchema: the patch-list decoder its unit suite drives directly, which the rpg door does not forward",
  "packages/server/src/domain/rpg/substrate/structured-round.ts":
    "RPG_STATE_CHANGES_FIELD: the structured round's payload field the embeddings ledger suites and the DeepSeek state-round suite script, which the rpg door does not forward",
  "packages/server/src/domain/rpg/substrate/views.ts": "RPG_AUDIT_ROUND_FAILED_SUMMARY: the audit-round failure line the DeepSeek state-round suite asserts",
  "packages/server/src/domain/rpg/substrate/inputs.ts":
    "rpgPatchSheetInputSchema and rpgUpdateConfigInputSchema: the procedure inputs whose key sets their unit suites parse directly, which the rpg door does not forward",
  "packages/server/src/domain/rpg/substrate/ruleset.ts":
    "applyRulesetVocabulary and RPG_RULESET_PROFILE: the additive ruleset vocabulary the config verb suite asserts",
  "packages/server/src/domain/rpg/substrate/config.ts": "RPG_CONFIG_MAX_TRACKERS: the tracker count cap the config verb suite fills a game to",
  "packages/server/src/domain/settings/verbs/upstream-probes.ts": "UPSTREAM_ANSWER_TTL_MS: the probe answer lifetime",
  "packages/server/src/domain/world-info/codec/lore-entry.ts":
    "UNTITLED_LORE_ENTRY_TITLE: the title an entry with no comment, name or key reads as, which the card codec suite asserts",
  "packages/server/src/domain/buddy/codec/index.ts":
    "BUDDY_BACKUP_MEMORIES_MAX, BUDDY_BACKUP_ENTRIES_MAX, BUDDY_BACKUP_SNAPSHOTS_MAX, BUDDY_BACKUP_BLOBS_MAX, buildBuddyPart and parseBuddyPart: the buddy part's caps and stamp bound, which the serde suite drives at a chosen restore time; the restore door reads the clock and writes every row of a part at a cap",
  "packages/server/src/infra/plugin-host/budgets.ts":
    "PLUGIN_ASSET_MAX_BYTES: the fetched-asset byte cap the image-cap suite sends one byte past; HOST_FN_DEADLINE_MS: the host-call bound the host-error wire suite raises a deadline under, and the failure-kind log suite times a slow answer against",
  "packages/server/src/domain/plugin/substrate/failure-log.ts":
    "invokeFailureKind: the classification the failure-kind suite reads a host deadline and a renamed guest error through",
  "packages/server/src/infra/plugin-host/cpu-guard.ts":
    "installCpuGuard and withinCpuWindow: the CPU guard its unit suite drives on a raw context, to plant the missed site no door can reach",
  "packages/server/src/infra/plugin-host/marshal.ts":
    "createGuestMarshal and GuestCallFailure: the marshal its unit suite builds host errors with outside any span, the missed site no door can reach",
  "packages/server/src/infra/plugin-host/module.ts": "getPluginQuickJS: the engine module that unit suite takes its raw context from",
  "packages/server/src/infra/plugin-host/process-argv.ts": "formatPluginBrokerArguments: the watchdog's broker launch the permission-drop suite repeats",
  "packages/server/src/infra/plugin-host/process-channel.ts":
    "parsePluginIpcMessage: the envelope parser the permission-drop and broker-loss suites read a real broker's messages through; PluginIpcSender and relayFrame: each hop's refusal its unit suite drives over a held channel",
  "packages/server/src/infra/plugin-host/process-permission.ts":
    "pluginBrokerExecArgv: the production flags the permission-drop suite starts a real broker under",
  "packages/server/src/infra/plugin-host/process-protocol.ts":
    "parseBrokerParentMessage, parseMessageLine and serializeMessage: the frame codec the permission-drop suite speaks as the watchdog; PLUGIN_BROKER_SYNC_TIMEOUT_MS: the synchronous seam bound the command bounds suite counts; channelFullBridgeResult and channelFullResponse: the refusal frames the channel suite routes; PLUGIN_INVOCATION_ENDED_PARKED: the answer the buddy build suite reads for a guest its run cancelled; rpcError, parseRpcError, fromRpcError and PluginInvocationEndedError: the broker wire's error codec the host-error wire suite sends a host error through",
  "packages/server/src/infra/plugin-host/rejection-tracker.ts":
    "installRejectionTracker, reportUnhandledRejections and releaseRejections: the tracker its unit suite drives on a raw context at the WASM wall, where no command can enter the guest to pump it",
  "packages/server/src/infra/plugin-host/sandbox.ts": "Sandbox: the sandbox class its unit suite constructs",
  "packages/server/src/infra/plugin-host/sync-channel.ts":
    "createSyncChannel: the Worker's reused call buffers its unit suite drives, whose identity no door shows inside the broker's Worker",
  "packages/server/src/infra/plugin-host/warm-runtime-pool.ts": "WarmRuntimePool: the runtime pool its unit suite constructs with a failing retirement",
  "packages/server/src/infra/plugin-host/watchdog-policy.ts":
    "brokerWatchdogFailure: the watchdog's judgement its unit suite drives with an injected clock, which no door reaches inside the watchdog process",
  "packages/server/src/infra/relay/quick-tunnel.ts":
    "RELAY_STOP_GRACE_MS and spawnQuickTunnel: the relay's stop grace, and the tunnel launch its own suite drives with an injected spawn to read the child's environment",
  "packages/server/src/infra/upstream-update/adapter.ts": "parseLatestRelease and parseMainHead: the pure release and head parsers",
  "packages/server/src/entry/compose/portability.ts":
    "LIFECYCLE_DOORS, NON_PORTABLE_CANON and PORTABLE_CANON_TABLES: the D329 portability registries their suites check",
  "packages/server/src/entry/contract/portability.ts": "NON_PORTABLE_CLASSES and the registry value shapes: the D329 portability vocabulary",
  "packages/server/src/primitives/regex/compile-probe.ts": "FIND_COMPILE_LIMIT_MS: the compile cost limit the write door's refusal names",
  "packages/contracts/src/automation/cel.ts": "triggerFactSchema: the guest-marshalling parser a plugin host's observed fact is read with",
  "packages/contracts/src/chat/bus.ts": "CHAT_WARNING_CODES and PROVIDER_ADJUSTMENT_KINDS: the warning vocabularies",
  "packages/contracts/src/chat/content-classes.ts": "CONTENT_CLASS_POLICY: the content-class projection table",
  "packages/contracts/src/chat/impersonation.ts": "impersonateStreamDeltaSchema: the impersonation delta parser",
  "packages/contracts/src/inference/builtin-providers.ts":
    "BUILTIN_PROVIDER_ROWS: the built-in row table whose literal ids key the sampler-source table, so a new row fails to compile there",
  "packages/contracts/src/import/persona-collision.ts": "PERSONA_COLLISION_CHOICES: the collision choice vocabulary",
  "packages/contracts/src/refinery/core.ts": "SCORE_MIN and SCORE_MAX: the score scale a custom score schema must keep",
  "packages/contracts/src/plugin/ui-host.ts": "PLUGIN_UI_CHAT_MESSAGES_LIMIT_MAX: the message read cap",
  "packages/contracts/src/plugin/view.ts": "PLUGIN_FANOUT_SKIP_REASONS: the fan-out skip vocabulary",
  "packages/contracts/src/prose-slot/index.ts": "proseOverrideFromLegacy: the legacy text lift",
  "packages/contracts/src/rpg/actor.ts":
    "rpgActorIdentitySchema, rpgActorVolatileSchema, rpgInventoryItemSchema and rpgRelationshipSchema: the actor part parsers",
  "packages/contracts/src/rpg/snapshot.ts": "RPG_PLOT_ACTS_MAX: the plot act maximum the stored plot and the scene patch share",
  "packages/contracts/src/rpg/trace.ts": "rpgTraceEventSchema: the trace event parser",
  "packages/contracts/src/rpg/tracker.ts": "rpgTrackerValueSchema: the tracker value parser",
  "packages/contracts/src/workloads/admission.ts": "WORKLOAD_UNFUNDED: the unfunded refusal code",
  "packages/db/src/query/check-list.ts": "checkList: the SQL literal-list formatter",
  "packages/ui/src/content/immersive-card/control-labels.ts": "IMMERSIVE_CARD_LABELS: the card header's control names",
  "packages/ui/src/lib/reduced-motion-now.ts":
    "resolveReducedMotion and APP_REDUCED_MOTION_ATTRIBUTE: the JS rule the CSS reduced-motion floor must agree with",
  "packages/client/src/data/import-tree-plan.ts": "planTreeImport: the folder import planner",
  "packages/client/src/features/workloads/lib/workloads-model.ts":
    "WORKLOAD_KIND_LABELS, ASSET_KIND_ITEMS, UNRESOLVED_OWNER_HANDLE and toProgressView: the job and asset kind names the pickers print, the owner name a row shows before its handle loads and the pure progress label rule",
  "packages/client/src/features/workloads/lib/portability-model.ts":
    "IMPORT_CONFIRM_NAMES, IMPORT_NOTHING_FOUND_NOTE and summarizeCardImport: the import review's control names, its empty-folder note and the pure summary rule",
  "packages/client/src/features/databank/lib/scrape-form-model.ts": "SCRAPE_FAILURE: the one failure line the add-document form and its toast both say",
  "packages/client/src/data/import-tree-served.ts": "planServedTreeImport: the served-tree import planner",
  "packages/client/src/features/chat/lib/chat-context-tab-labels.ts":
    "CHAT_CONTEXT_TAB_LABELS and CHAT_CONTEXT_TABLIST_NAME: production context tab names used by navigation assertions",
  "packages/client/src/features/chat/lib/composer-menu-names.ts": "COMPOSER_CLEAR_INPUT_NAME and its siblings: the composer menu item names",
  "packages/client/src/features/chat/lib/composer-tail-copy.ts": "waitingForLabel and REPLY_NOW_NAME: the words of the line under the composer",
  "packages/client/src/features/chat/lib/chat-options-names.ts": "CHAT_DELETE_NAME and its siblings: the room options menu item names",
  "packages/client/src/lib/context-toggle-label.ts": "contextToggleLabel: the detail toggle's name in both states",
  "packages/client/src/lib/injections-label.ts":
    "sentInjectionLabel: the name the prompt view gives each injection a turn sent, which its component test reads the lines by",
  "packages/client/src/lib/context-pane-names.ts":
    "the side panes' names, edge controls and exits the shell prints, which the walk opens and dismisses a pane by",
  "packages/client/src/lib/rail-names.ts":
    "PRIMARY_NAV_NAME, YOU_TAB_LABEL and DATABANK_SECTION_LABEL: the rail navigation's name, its You tab and the Databank section's name",
  "packages/client/src/lib/keep-mine-name.ts": "KEEP_MINE_NAME: the door that keeps the user's own version, which the prose action suite presses",
  "packages/client/src/lib/overflow-names.ts":
    "TRAIL_OVERFLOW_LABEL and BAND_OVERFLOW_LABEL: the More triggers an action folds into when its row runs out of room, which the walk presses it through",
  "packages/client/src/lib/row-menu-names.ts": "ROW_RENAME_NAME and its siblings: the library row menu items and the delete confirm title",
  "packages/client/src/lib/search-empty-names.ts": "NO_MATCHES_TITLE and CLEAR_SEARCH_NAME: the words a searched-empty list prints",
  "packages/client/src/lib/list-band-names.ts": "BAND_NEW_LABEL: the list band's New door, which a section case opens its create form by",
  "packages/client/src/lib/account-field-names.ts":
    "ACCOUNT_HANDLE_FIELD_NAME and ACCOUNT_PASSWORD_FIELD_NAME: the account fields sign-in, invite and create-user forms print",
  "packages/client/src/features/imagery/lib/imagine-names.ts":
    "IMAGINE_MODE_NAME and its siblings: the imagine options' field names and the imagery dialogs' titles and edit door",
  "packages/client/src/features/chat/lib/appearance-avatars-model.ts":
    "APPEARANCE_AVATARS_SUBCATEGORY: the Avatars section's model, whose setting names its pane and its test both read",
  "packages/client/src/features/chat/lib/appearance-message-details-model.ts":
    "APPEARANCE_MESSAGE_DETAILS_SUBCATEGORY: the Message details section's model, whose setting names its pane and its test both read",
  "packages/client/src/features/chat/lib/appearance-message-style-model.ts":
    "APPEARANCE_MESSAGE_STYLE_SUBCATEGORY: the Message style section's model, whose setting names its pane and its test both read",
  "packages/client/src/features/chat/lib/chat-behavior-message-handling-model.ts":
    "CHAT_MESSAGE_HANDLING_SUBCATEGORY: the Message handling section's model, whose setting names its pane and its test both read",
  "packages/client/src/features/app-shell/lib/appearance-effects-model.ts":
    "APPEARANCE_EFFECTS_SUBCATEGORY: the Effects section's model, whose setting names its pane and its test both read",
  "packages/client/src/features/app-shell/lib/appearance-accessibility-model.ts":
    "APPEARANCE_ACCESSIBILITY_SUBCATEGORY: the Accessibility section's model, whose setting names its pane and its tests both read",
  "packages/client/src/features/auth/lib/reauth-names.ts": "REAUTH_MODAL_TITLE: the re-auth prompt's title, which its landing test names the dialog by",
  "packages/client/src/features/plugin/lib/buddy-approval-copy.ts":
    "BUDDY_INSTALL_ENABLE_NAME and its siblings: the buddy approval screen's headings, door and empty line",
  "packages/client/src/features/buddy/lib/buddy-copy.ts":
    "DEN_SECTION_LABEL and its siblings: the Den's rail name, hatch offer, console, Workshop and inbox names",
  "packages/client/src/features/buddy/lib/history-copy.ts":
    "HISTORY_KIND_WORDS and its siblings: the Changes view's list name, kind words, restore confirm and binary line",
  "packages/client/src/features/buddy/lib/hatch-run-copy.ts":
    "HATCH_DRAFT_ACTION and its siblings: the draw-your-own hatch run's steps, row names, problems and picture counts",
  "packages/client/src/features/buddy/lib/fork-copy.ts":
    "DEN_FORK_ACTION and its siblings: the Den's fork, merge, change-familiar and draw-your-familiar names",
  "packages/client/src/features/plugin/lib/plugin-command-copy.ts":
    "PLUGIN_ACTIONS_NAME and its siblings: the composer's plugin command menu, argument dialog and undo names",
  "packages/client/src/features/workloads/lib/import-library-names.ts":
    "IMPORT_FOLDER_NAME and its siblings: the import section's doors, its preflight report and the persona review's answers",
  "packages/client/src/features/workloads/lib/st-export-names.ts":
    "ST_EXPORT_OPEN_NAME and its siblings: the SillyTavern export's preflight, its door names and its left-behind reasons",
  "packages/client/src/features/workloads/lib/workloads-names.ts":
    "WORKLOAD_JOB_FIELD_NAME and its siblings: the Jobs, Schedules, export and tuning sections' names",
  "packages/ui/src/primitives/selection-bar/selection-bar-names.ts": "SELECTION_CLEAR_NAME and selectionCountLabel: the selection bar's names",
  "packages/ui/src/primitives/color-field/color-field-names.ts":
    "COLOR_HEX_FIELD_NAME and colorPickerName: the colour field's hex box and picker names, which the Look walk records the popup by",
  "packages/client/src/lib/clipboard-names.ts": "COPIED_TO_CLIPBOARD_NOTICE: the notice a copy raises, which the chat walk's copy step waits on",
  "packages/client/src/features/character/lib/character-actions.ts":
    "CHARACTER_ACTIONS: the character verb registry whose labels the row menu, context kebab and bulk bar print",
  "packages/ui/src/primitives/toast/toast-names.ts": "TOAST_CLOSE_NAME and its siblings: the names a toast prints",
  "packages/ui/src/primitives/macro-textarea/macro-textarea-names.ts": "MACRO_SUGGESTIONS_NAME: the macro completion list's name",
  "packages/ui/src/primitives/log-viewer/log-viewer-names.ts": "UNNAMED_LOG_NAME: the name a log viewer prints for a log with no name",
  "packages/ui/src/primitives/file-dropzone/file-dropzone-names.ts": "REFUSAL_GLYPH_NAME: the glyph that leads a file control's refusal line",
  "packages/ui/src/primitives/number-field/number-field-names.ts": "the stepper verbs and the bounds sentence a number field is named and described by",
  "packages/ui/src/primitives/hint-trigger/hint-trigger-names.ts": "hintTriggerName: the name a hint trigger and its popup carry for the row they annotate",
  "packages/ui/src/code-editor/code-editor-names.ts": "DIAGNOSTIC_SEVERITY_LABEL: the severity words the code editor announces a diagnostic with",
  "packages/ui/src/content/lightbox/control-labels.ts": "lightboxName: the name a media viewer dialog carries for what it shows",
  "packages/ui/src/content/message-media/message-media-names.ts":
    "MEDIA_UNAVAILABLE_TEXT and externalMediaLoadName: the tile a message image that cannot load prints, and the click-to-load placeholder",
  "packages/client/src/lib/image-size-copy.ts":
    "IMAGE_NEGATIVE_PROMPT_NOUN and IMAGE_NEGATIVE_PROMPT_FIELD_NAME: the image field's name, which the rule editor's optional field controls are named by",
  "packages/client/src/lib/view-transition-names.ts": "SHELL_SWAP_DEADLINE_PROPERTY: the grid property a swap spec stretches to hold the old frame",
  "packages/client/src/forms/editor/bound-fields/macro-field-names.ts": "macroTokenCountLine: the estimated token count a macro field prints under its value",
  "packages/client/src/forms/editor/bound-fields/secret-field-names.ts":
    "REVEAL_SECRET_NAME and CONCEAL_SECRET_NAME: the reveal press beside a secret field, which the add-connection spec moves focus to",
  "packages/client/src/features/rpg/lib/tracker-names.ts":
    "trackerFieldName and the tracker value names: the per-carrier field and rest-button names the rpg panels print",
  "packages/client/src/forms/editor/autosave-status-names.ts": "AUTOSAVE_SAVED_TEXT and its siblings: the words the shared autosave readout prints",
  "packages/client/src/forms/entity-form-base.ts": "DEFAULT_DEBOUNCE_MS: the autosave debounce a held-window case waits past to see a second write",
  "packages/client/src/features/character/lib/character-names.ts":
    "CHARACTER_EDITOR_NAME and its siblings: the accessible names the Characters library, editor and dialogs print",
  "packages/client/src/lib/character-facet-labels.ts":
    "CHARACTER_FACET_LABELS: the names of a card's text fields, which the editor's facet rows and a macro diagnostic's field name both print",
  "packages/client/src/features/character/lib/character-refusal-notice.ts":
    "characterRefusalCopy: the copy a coded character refusal raises, which a notice case reads its expected toast from",
  "packages/client/src/features/chat/lib/warning-notice.ts":
    "warningNotice: the notice each chat warning code raises, which a notice case reads its expected toast from",
  "packages/client/src/features/chat/lib/context-room.ts":
    "contextFitSegments: the segments of the divider's budget line, which the readout case reads its expected text from",
  "packages/client/src/features/chat/lib/regex-stop-copy.ts":
    "the On screen roster's marks and reasons for a script this browser stopped or a server pass skipped",
  "packages/client/src/features/config/lib/config-copy.ts": "CONFIG_SECTION_LABEL: the settings section labels",
  "packages/client/src/features/notifications/lib/notifications-copy.ts":
    "DEFERRED_TURN_HOST_UNAVAILABLE_COPY: the notice a dropped queued reply raises when its host is unavailable, which the inbox case reads its expected row from",
  "packages/client/src/features/notifications/lib/notification-row-copy.ts":
    "rowCopy: the sentence one notification says, which the inbox row and the toast raised for the same row both print, and the toast case reads its expected title from",
  "packages/client/src/features/notifications/lib/notification-delivery-model.ts":
    "DELIVERY_ITEMS and deliveryKindLabel: the words the notification delivery rows and their options wear, which the settings case locates the controls by",
  "packages/client/src/lib/stamp-copy.ts":
    "STAMP_LEADS and its members (CREATED_STAMP_LEAD, EDITED_STAMP_LEAD and the rest): the words the stamps on library and admin rows open with",
  "packages/client/src/lib/macro-diagnostic-names.ts":
    "MACRO_DIAGNOSTIC_SLOT, MACRO_SEVERITY_WORDS and macroLineWords: the slot, the severity words and the line words of a macro diagnostic, which the macro field and drawer suites read",
  "packages/client/src/lib/dialog-verbs.ts": "DIALOG_VERBS: the exit and commit words every dialog prints, which the surface walk drivers locate controls by",
  "packages/client/src/lib/word-lists-names.ts":
    "WORD_LISTS_EMPTY_TEXT and its siblings: the Word lists library, member editor, import dialog and preset Words section names",
  "packages/client/src/lib/word-vocabulary.ts":
    "wordEffectText and WORD_ROUTE_WORDS: the words a list's effect and an entry's route print, which the library and Words section cases read",
  "packages/client/src/routes/route-pending-names.ts":
    "ROUTE_PENDING_NAME: the router's pending mark, which a slow-guard case reads to prove the window is open",
  "packages/client/src/components/shared-control-names.ts":
    "TAG_NAME_FIELD_NAME and its siblings: the names of controls a shared component mounts for several features",
  "packages/client/src/components/model-run-confirm-copy.ts":
    "MODEL_RUN_ESTIMATE_FAILED: the notice title a paid run raises when its call count cannot be read, which the schedule save case reads",
  "packages/client/src/components/wire-view-names.ts": "WIRE_TOOLS_HEADING: the heading the shared wire view prints over the tools a request offered",
  "packages/client/src/features/chat/lib/transcript-copy.ts":
    "CHAT_PRINT_COVERAGE and the history pager's status line: the transcript copy a print or pager case reads",
  "packages/client/src/features/chat/lib/message-readout-names.ts":
    "UNPRICED_COST_WORDS and its siblings: the words, ids and modality split the metadata row prints beside a reply's cost and tokens",
  "packages/client/src/features/chat/lib/chat-surface-names.ts":
    "CHAT_CLEAR_SEARCH_NAME and its siblings: the chat list, composer, gallery, injection and members names",
  "packages/client/src/features/chat/lib/chat-attach-names.ts":
    "CHAT_ATTACH_BOOK_NAME and its siblings: the This-chat tab's attach doors, pickers, empty states and refusals",
  "packages/client/src/features/chat/lib/chat-settings-names.ts":
    "CHAT_ADD_INJECTION_NAME and its siblings: the This-chat tab's injection, override, prose and group form names",
  "packages/client/src/features/chat/lib/memory-view-copy.ts":
    "memoryStrikeName and its siblings: the Memory tab's control names, who-remembers lines and status subjects",
  "packages/client/src/features/chat/lib/server-fact-words.ts":
    "serverFactWords: the fact line and fix name the reply-failure line prints for each server fact a refused turn states",
  "packages/client/src/features/chat/lib/members-names.ts":
    "CHAT_INVITE_PEOPLE_NAME and its siblings: the Members panel, row menu, card viewer and join dialog names",
  "packages/client/src/features/chat/lib/command-palette-names.ts": "COMMAND_MODAL_TITLE and COMMAND_PALETTE_NAME: the command modal's title and input",
  "packages/client/src/lib/chat-launch-names.ts": "NO_CHAT_SELECTED_TITLE: the Chats section's no-selection state a dead room returns the reader to",
  "packages/client/src/lib/chat-title.ts": "deriveChatTitle: the title a room's heading and its chat list row print, which a room case finds the open room by",
  "packages/client/src/features/chat/lib/message-action-names.ts":
    "MESSAGE_EDIT_NAME and its siblings: the transcript row's action, tool call and wire viewer names",
  "packages/client/src/features/config/lib/config-control-names.ts": "CONFIG_THEME_NAME_FIELD_NAME and its siblings: the theme builder control names",
  "packages/client/src/features/world-info/lib/world-info-names.ts": "WORLD_INFO_NEW_BOOK_NAME and its siblings: the books library and entry editor names",
  "packages/client/src/features/regex/lib/regex-names.ts": "REGEX_FIND_PATTERN_NAME and its siblings: the regex editor, tester and pipeline names",
  "packages/client/src/features/databank/lib/databank-names.ts": "DATABANK_SEARCH_NAME and its siblings: the library, Home tile, add dialog and landing names",
  "packages/client/src/features/databank/lib/databank-copy.ts": "DATABANK_INGEST_GLOSS: the gloss the Home Documents tile teaches an empty bank with",
  "packages/client/src/features/discovery/lib/corpus-search-targets.ts":
    "CORPUS_SEARCH_TARGETS: the closed set of Corpus search targets, one suite case per kind and label",
  "packages/client/src/features/databank/lib/databank-upload-copy.ts":
    "DOCUMENT_UPLOAD_FAILURE: the add dialog's sentence for each refusal code of an uploaded file",
  "packages/client/src/features/config/lib/theme-import-copy.ts":
    "themeImportLeftoverTitle and its siblings: the Looks section's note for the settings an imported theme left behind",
  "packages/client/src/features/app-shell/lib/appearance-sizing-model.ts":
    "APPEARANCE_SIZING_SUBCATEGORY: the labels and keys of the Sizing section's settings, which the Looks note names by the same labels",
  "packages/client/src/features/preset/lib/preset-names.ts": "PRESET_DELETE_SECTION_TITLE: the section delete confirmation's title",
  "packages/client/src/features/roster-preset/lib/roster-names.ts": "ROSTER_SAVED_NAME and ROSTER_ALL_NAME: the saved-rosters modal and Home tile names",
  "packages/client/src/features/discovery/lib/corpus-control-names.ts":
    "CORPUS_SEARCH_TARGET_NAME and its siblings: the Corpus list, browse, gem shelf and model-route list names",
  "packages/client/src/features/discovery/lib/corpus-computed-copy.ts":
    "CORPUS_COMPUTED_LEAD and CORPUS_EMBEDDING_SPACE_LEAD: the words the stamp under each Corpus result list opens with",
  "packages/client/src/features/app-shell/lib/app-shell-names.ts":
    "SKIP_TO_CONTENT_NAME and its siblings: the command chip, the skip link, the You sheet groups and the Background section's names",
  "packages/client/src/features/user-admin/lib/user-admin-names.ts":
    "ADMIN_APPROVALS_NOTE and its siblings: the Admin pane's approvals, sessions, embed and reset names, the Users sort labels and its override field names",
  "packages/client/src/features/user-admin/lib/admin-create-user-labels.ts":
    "ADMIN_CREATE_USER_NAME: the Users section's create-user door and dialog title, read from the settings catalog",
  "packages/client/src/features/app-shell/lib/appearance-background-labels.ts":
    "BACKGROUND_IMAGE_NAME and its siblings: the Background section's library grid, fit and blur names, read from the settings catalog",
  "packages/client/src/features/workloads/lib/workloads-schedule-labels.ts":
    "SCHEDULE_CREATE_TITLE: the create-schedule dialog's title, read from the settings catalog",
  "packages/client/src/features/credentials/lib/connections-list-labels.ts":
    "CONNECTIONS_LIST_NAME: the Connections list's heading, read from the settings catalog",
  "packages/client/src/features/auth/lib/pending-join-names.ts":
    "PENDING_JOIN_NOT_NOW_NAME and its siblings: the sign-in card's headings and presses, and the invite arms' headings, notes and persona field",
  "packages/client/src/features/discovery/lib/character-facet.ts": "characterFacetLine: the genre, tone and setting line a browse row prints",
  "packages/client/src/features/discovery/lib/corpus-vocabulary.ts": "distilledCensus: the distilled-against-library phrasing the Corpus list band prints",
  "packages/client/src/features/refinery/lib/reason-copy.ts":
    "DROP_REASON_COPY: the refusal text each dropped field's chip and note print, which the review and action-group suites read",
  "packages/client/src/features/config/lib/theme-row-names.ts": "themeActionsName: the name of a Looks theme row's actions menu",
  "packages/client/src/features/workloads/lib/import-folder-copy.ts":
    "IMPORT_FOLDER_WRONG_FOLDER: the sentence the SillyTavern folder import prints when the folder is not a user folder",
  "packages/client/src/lib/avatar-upload-copy.ts":
    "AVATAR_UPLOAD_FAILED and its siblings: the lines the shared avatar upload control prints for a failed upload and a refused write",
  "packages/client/src/lib/turn-refusal-copy.ts":
    "TURN_ROOM_CLOSING_COPY and its siblings: the toast a refused turn raises for each room state, which the send refusal case reads",
  "packages/client/src/lib/revoked-key-copy.ts":
    "REVOKED_KEY_COPY: what the Saved keys row, the connection badge, the Model roles readout and the composer say per revocation reason",
  "packages/client/src/lib/display-pass-copy.ts":
    "displayScriptsStoppedTitle and its siblings: the one notice the display pass raises for a stopped regex script, which the display script cases read",
  "packages/client/src/components/framed-link-names.ts": "FRAMED_LINK_CONFIRM_LABEL: the confirm a link clicked inside a routed card or reply frame opens",
  "packages/client/src/components/framed-link-pace.ts":
    "FRAMED_LINK_FREE_CANCELS and FRAMED_LINK_FIRST_WAIT_MS: the pace at which a routed frame's links raise the confirm again after Cancels",
  "packages/client/src/features/chat/lib/send-failure-copy.ts": "SEND_FAILED_TITLE: the toast a failed send raises for a reason the turn copy does not name",
  "packages/client/src/features/chat/lib/server-fact-copy.ts":
    "samplerRefusedLine and stopSendingSamplerName: the reply-failure line's server fact and its one-click fix, which the reply-failure suite reads back",
  "packages/client/src/features/preset/lib/server-fact-actions-names.ts":
    "ADD_SAMPLER_NAME, ADD_SAMPLER_PICK_LABEL and addSamplerSaveName: the preset screen's add-sampler action, which the deck suite drives",
  "packages/client/src/lib/card-import-copy.ts":
    "CARD_IMPORT_REFUSED_ONE and its siblings: the refusal sentence the character import dialog and the backup import both say for a picture that is not a card",
  "packages/client/src/lib/in-library-copy.ts":
    "chatInLibraryNotice and its siblings: what the chat, card and book imports and the restore summary say for a file the library already holds",
  "packages/client/src/lib/config-search-tokens.ts": "CONFIG_PLUGIN_TOKEN: the Settings map's plugin narrowing token a completion row leads with",
  "packages/client/src/lib/use-focus-on-mount.ts":
    "PRESS_RENDER_WINDOW_MS: how long after a press a surface may still arrive from the body on that press's account",
  "packages/client/src/features/refinery/lib/refinery-section-label.ts": "REFINERY_LIST_TITLE: the name the Refinery list pane's focus target announces",
  "packages/client/src/features/refinery/lib/refinery-names.ts":
    "REFINERY_VERSIONS_NAME, refineryCompareToggleName and REFINERY_VERSION_LOADING_TEXT: the context pane's version history names",
  "packages/client/src/features/refinery/lib/stage-mode-names.ts":
    "SETUP_MODE_ROWS, SETUP_CUSTOM_SCHEMA_TEXT and SCORE_MODE_LABELS: the Setup tab's mode picker names, the line a stage on a saved schema prints and the score modes' labels",
  "packages/client/src/features/refinery/lib/schema-line.ts":
    "savedSchemaLine and schemaVersionText: the lines that name a saved schema's version in the Setup row and the schema editor",
  "packages/client/src/features/refinery/lib/setup-door-names.ts":
    "SETUP_SCHEMA_ROWS and setupDoorName: the Setup tab's schema rows and the press that opens each",
  "packages/client/src/features/refinery/lib/schema-draft.ts":
    "refusalSentenceOf: the sentence a JSON bound refusal code reads as, which the schema editor and its refusal note both print",
  "packages/client/src/features/refinery/lib/verdict.ts": "verdictWordOf: the display word the analyze verdict banner paints",
  "packages/client/src/features/refinery/lib/render-plan.ts":
    "scopeChipLabelOf: the pure rule, over contracts' renderHintOf, that names the field the scope dialog's checkbox prints",
  "packages/client/src/features/plugin/lib/plugin-surface-names.ts": "PLUGIN_SEARCH_SUBMIT_NAME: the plugin browse search's submit button",
  "packages/client/src/features/plugin/lib/extensions-copy.ts": "EXTENSIONS_GONE_TITLE: the vanished page's title",
  "packages/client/src/features/plugin/lib/plugin-copy.ts":
    "approveLabel, enablePluginLabel, showInChatSwitchName, PLUGIN_ON_STATUS_LABEL, CHAT_PANEL_HIDE_LABEL and CHAT_PANEL_UNDO_LABEL: production action, status and switch names required by the no-copied-label contract",
  "packages/client/src/features/automation/lib/rule-copy.ts": "ruleEnabledSwitchName: the per-rule enable switch name",
  "packages/client/src/features/automation/lib/automation-names.ts":
    "RULE_EDITOR_NAME, ruleTestName and their siblings: the rule list, row, editor and library-wide section names",
  "packages/client/src/features/workloads/lib/workloads-schedule-model.ts": "scheduleEnabledSwitchName: the per-schedule enable switch name",
  "packages/client/src/features/workloads/lib/workloads-result-copy.ts":
    "INDEX_SKIPPED_LABEL and INGEST_SKIPPED_LABEL: the words a finished index or databank job prints after its skipped count",
  "packages/client/src/features/config/lib/appearance-looks-nav.ts":
    "APPEARANCE_LOOKS_SUBCATEGORY: the Looks section's model, whose heading its pane and its stability test both read",
  "packages/client/src/features/workloads/lib/workloads-failure-copy.ts":
    "OTHERS_CONTROLS_HIDDEN_TEXT: the line a delegated admin reads when the account list fails",
  "packages/client/src/features/preset/lib/assembly-model.ts": "sectionEnabledSwitchName: the per-section enable switch name on a rack row and in its drill-in",
  "packages/client/src/features/chat/lib/regex-section-model.ts":
    "regexScriptEverywhereSwitchName and regexTierAllowedSwitchName: the regex script and tier switch names",
  "packages/client/src/features/user-admin/lib/admin-model.ts":
    "userEnabledFieldName and adminSaveName: the per-account enabled switch and the admin override row Save names",
  "packages/client/src/features/user-admin/lib/admin-provider-model.ts":
    "ADMIN_PROVIDER_DEFAULTS and adminProviderDraft: the provider form's seed and its refusals, which the draft suite drives field by field",
  "packages/client/src/lib/endpoint-feature-leaves.ts":
    "ANTISLOP_NEEDS, SAMPLER_ENVELOPE_NEEDS and SUMMARIZE_CONCURRENCY_NAME: the own-server switch lines and the utility-calls fact name the connection editor suites locate rows by",
  "packages/client/src/features/user-admin/lib/admin-provider-features.ts":
    "FEATURE_LEAVES: the quirk leaves the Admin provider dialog edits, whose labels its suite locates each field by",
  "packages/client/src/lib/provider-labels.ts":
    "PROVIDER_AUTH_LABELS and its siblings: the plain names of a provider row's sign-in, wire, dialect, model list, chat APIs and tasks, which the Admin provider dialog and Connections picker print",
  "packages/client/src/features/user-admin/lib/system-tuning-nav.ts": "SYSTEM_TUNING_SUBCATEGORY: the System tuning section label its admin Save names",
  "packages/client/src/features/user-admin/lib/rate-limits-nav.ts": "RATE_LIMITS_SUBCATEGORY: the Rate limits section label its admin Reset names",
  "packages/client/src/features/user-admin/lib/memory-tuning-nav.ts": "MEMORY_TUNING_SUBCATEGORY: the Memory tuning section label its admin Reset names",
  "packages/client/src/features/user-admin/lib/system-config-nav.ts":
    "MEDIA_TRUST_SUBCATEGORY, MULTI_USER_SUBCATEGORY and OPERATIONS_SUBCATEGORY: the section labels their admin Reset names",
  "packages/client/src/lib/background-jobs.ts": "BACKGROUND_JOB_LOGS: the log line a background job writes in place of a toast",
  "packages/client/src/features/persona/lib/persona-copy.ts":
    "PERSONA_NAME_REQUIRED, CLEAR_PIN_NAME, nowDefaultNotice and their siblings: the persona editor's field and footer names, its blank-name error, the clear-pin action and the crown-moved notice",
  "packages/client/src/features/plugin/lib/plugin-model-copy.ts":
    "PLUGIN_MODEL_HEADING: the production model disclosure name used by plugin presentation assertions",
  "packages/client/src/features/plugin/lib/plugin-panel-copy.ts":
    "CHAT_PLUGINS_* and its siblings: panel navigation, empty-state, placement, dialog title and page kicker names",
  "packages/client/src/features/stats/lib/leaderboard-row-attr.ts":
    "LEADERBOARD_ROW_ATTR: the attribute a leaderboard row wears, which the corpus workbench e2e addresses rows by",
  "packages/client/src/features/tag/lib/tag-list-name.ts": "TAG_LIST_NAME and TAG_FILTER_NAME: the Labels finder's list and filter names",
  "packages/client/src/features/stats/lib/analytics-names.ts":
    "ANALYTICS_LEADERBOARD_NAME and its siblings: the Insights leaderboard list, models tab and figure names",
  "packages/client/src/features/stats/lib/analytics-copy.ts": "APPROX_DATES_NOTE and its siblings: the note Insights prints for approximate message dates",
  "packages/client/src/features/discovery/lib/route-cost.ts":
    "ROUTE_COST_LEAD, ROUTE_COST_REPORTED, ROUTE_COST_ESTIMATED and routeMoney: the words and figure a model route's cost line prints",
  "packages/client/src/lib/estimate-mark.ts": "ESTIMATE_MARK: the mark every estimated figure wears",
  "packages/client/src/lib/app-ready-attribute.ts": "APP_READY_ATTR: the readiness attribute the boot veil exits on",
  "packages/client/src/lib/flank-names.ts":
    "SIDECAR_PANELS_LABEL and SIDECAR_PANELS_NOUN: the names the sidecar column, its edge control and its sheet print, which the room journey locates them by",
  "packages/client/src/state/create-persisted-store.ts": "createPersistedStore: the persisted-store factory a type contract reads",
  "packages/client/src/state/durable-local-keys.ts":
    "APPEARANCE_BOOT_HINT_NAME and APPEARANCE_BOOT_HINT_VERSION: the key and version the boot hint persists under",
  "packages/client/src/compose/config-groups.ts": "configGroups: the shipped config group registry",
  "packages/client/src/compose/contributors.ts": "chromeWidgets: the shipped chrome widget registry",
  "packages/client/src/compose/home-tiles.ts": "homeTiles: the shipped home tile registry",
  "packages/workbench/src/commands.ts": "HOST_COMMAND_ACTION: the agent action each host command asks its grant for",
  "packages/workbench/src/host-result.ts": "hostRefusalText: the line a refused host command prints, for each refusal",
  "packages/workbench/src/protocol.ts": "ARG_CHARS_MAX, ARGS_MAX and SOURCE_CHARS_MAX: the request bounds an honest script is refused past",
  "packages/workbench/src/refusal-line.ts":
    "HOST_REFUSED_EXIT and the refusal line's mark and separators: the exit code of a refused host command and the shape of the line the model reads",
  "packages/workbench/src/just-bash-dropped.ts": "JUST_BASH_DROPPED: the just-bash dependencies the overrides drop and the grant walk skips",
  "packages/workbench/src/limits.ts": "WORK_BYTES_MAX: the /work byte cap the cap case fills past",
  "packages/workbench/src/paths.ts": "workspacePath: the one workspace path check, which its unit suite drives directly",
  "packages/workbench/src/run.ts": "WorkbenchInputError: the refusal class of a seed that breaks the workspace rules",
  "packages/inference/src/backends/http/error-classify.ts":
    "providerErrorFromHttp, OPENAI_SPEND_CODES and ANTHROPIC_SPEND_CODES: the HTTP refusal classifier its own unit suite drives over recorded vendor bodies, and the billing codes the retry suite sends one refusal for, which no inference door forwards",
  "packages/inference/src/backends/http/capped-body.ts":
    "overreadLimit: the read bound of a body shown to a reader, which the straddle suite sizes a body to so a key lands across the cut, and which no inference door forwards",
  "packages/inference/src/backends/agent-sdk/session/frames.ts":
    "buildSeedFrames, sessionMatchesSeed, sessionContainsSeedPrefix and isBranchDivergence: the resume gate's run-by-run comparison its unit suite drives over hand-built stored sessions and seeds, which no inference door forwards",
  "packages/inference/src/backends/http/capture-scope.ts":
    "createWireCaptureScope: the scope the runtime builds for a scoped capture, whose per-turn budget its unit suite drives directly and which no inference door forwards",
  "packages/inference/src/backends/http/sse.ts":
    "encodeSseData, parseOpenAiSse, SSE_BUFFER_LIMIT, SSE_DONE_LINE and sseFrameTransform: the SSE framing its unit suite drives over hand-cut byte chunks, whose buffer bound and malformed-frame refusals no inference door forwards",
  "packages/inference/src/backends/http/retry.ts":
    "runWithPreCommitRetry and DEFAULT_MAX_ATTEMPTS: the pre-commit retry loop its unit suite drives over scripted attempts, and the retry budget of the HTTP wires which the hosted-row suite spends turn by turn to prove a rate limit ends after it, neither of which an inference door forwards",
  "packages/inference/src/backends/http/rate-limit-headers.ts":
    "rateLimitCanaryEvent, rateLimitFromHeaders and retryAfterResetsAt: the vendor rate-limit header reader its unit suite drives over recorded header sets, which no inference door forwards",
  "packages/inference/src/catalog/joined-warm.ts":
    "joinedWarms: the join of concurrent warm reads its suite drives over scripted warms, whose shared-failure refusal no inference door forwards",
  "packages/inference/src/backends/http/provider-log.ts":
    "PROVIDER_CACHE_EVENT, PROVIDER_CAPABILITY_EVENT, PROVIDER_SAMPLING_EVENT and PROVIDER_UNMODELLED_EVENT: the log events the backends emit, which the suites read back from the log ring by event name",
  "packages/inference/src/contract/provider-events.ts":
    "EMBED_CLAMPED_EVENT and RERANK_CLAMPED_EVENT: the log events of a text cut to a model's window, which the embed and rerank suites read back from the log ring by event name",
  "packages/inference/src/contract/sanitize.ts":
    "NO_PROVIDER_SECRETS, resolvedScrubSet, scrubbedText and scrubbedError: the empty credential scrub set and the one the HTTP boundary hands the capture, which the echo suite builds to prove an echoed key is redacted, and the scrubber's mints, which a suite driving a seam that takes only scrubbed words or a scrubbed cause mints its fixture through",
  "packages/inference/src/contract/scrubbed.ts":
    "ScrubbedText, ScrubbedWarning and the other scrubbed shapes, ownText and joinedText: the brand a failure's words, a warning and a diagnostics read accept, which the type suite pins field by field and the warning suites type their sinks with",
  "packages/inference/src/backends/local-light/local-light-copy.ts":
    "NOT_HUB_MODEL_ID_MESSAGE, IMAGE_NOT_BYTES_MESSAGE, CACHE_DIR_NOT_CREATABLE_MESSAGE, INFERENCE_QUEUE_FULL_MESSAGE and HEAD_FILE_LIMIT_BYTES: the words the local-light worker host throws for a path-shaped model id or a string image, the model cache throws for a directory it cannot create and the scheduler throws for a full queue, which the input-guard, cache-directory and kernel suites assert, and the head-file download bound the download-cap suite serves one byte past, and TRANSFORMERS_LOADER_FRAMES, the loader functions the vendor-literal conformance suite finds in the installed transformers dist",
  "packages/inference/src/backends/openai-compat/tokenize-copy.ts":
    "TOKENIZER_GATE_REASONS, PROXY_READINESS, ProxyReadiness and proxySilentLine: the words an editor read shows for a word a proxy kept from its model's server, and the log line for a proxy that did not answer, which the proxy tokenize suite asserts per answer",
  "packages/inference/src/backends/openai-compat/think-tags.ts":
    "thinkTagMiddleware: the middleware gate its stream-split unit suite drives over a synthetic part stream, which no inference door forwards",
  "packages/inference/src/identity/route-key.ts":
    "routeMatches: the route-cell comparison its own unit suite drives member by member, which no inference door forwards",
  "packages/inference/src/backends/openai-compat/body.ts":
    "shapeOutboundBody: the outbound body shaper, whose reattach guard the shaping suite drives with a converted body no shipped converter produces, which no inference door forwards",
  "packages/inference/src/backends/language-model/prompt.ts":
    "buildWirePlan: the wire plan the shaping suite hands the shaper beside a body one row short of it, which no inference door forwards",
  "packages/inference/src/backends/language-model/fetch.ts":
    "wrapFetch: the V4 transport's capture tap, whose echo gate only a scripted stream can drive and which no inference door forwards",
  "packages/inference/src/backends/openai-compat/response-map.ts":
    "responseMapTranslation: the reply reshaper the body-guard and carry suites hand the capture tap, whose unparsable-JSON and carried-field cases only a scripted reply can drive and which no inference door forwards",
  "packages/inference/src/backends/language-model/result.ts":
    "toChatResult: the drained-stream → ChatResult fold its unit suite asserts the absent-key rule through, which no inference door forwards; TOOL_FEATURE_PREFIXES and SDK_SETTING_KNOB: the SDK warning feature spellings the warning fold reads, which the vendor-literal conformance suite compares with the installed SDK's own warning features, and which the unsupported-settings suite reads to state every sampler an SDK call option carries",
  "packages/inference/src/backends/language-model/stream.ts":
    "drainStream and STREAM_CUT_WITHOUT_FINISH_PART: the V4 fold its unit suite drives over a synthetic part stream, and the sentence of the cut the conformance suite reads, which no inference door forwards",
  "packages/inference/src/backends/wire/list-copy.ts":
    "the warn lines a model list writes for the rows it left off, skipped, priced as unknown or refused a limit, and the reasons a list gives for listing nothing without a saved credential, a server URL or the bundled Claude runtime, which the catalog list suites read back",
  "packages/client/src/lib/connection-refusal-words.ts":
    "BUDDY_NOT_HATCHED_REFUSAL, BUDDY_DISABLED_REFUSAL, BUDDY_OFF_REFUSAL and the declared route, server parameter and sent-as refusal reasons and steps: the sentences a connection write's refusal is said in, in a zero-import module the refusal specs read by name",
  "packages/client/src/features/imagery/lib/image-refusal-copy.ts":
    "the user's words for each image refusal cause, a type-only-import record the refusal toast spec reads by cause",
  "packages/inference/src/backends/wire/vendor-metadata-witness.ts":
    "foldUnnamedFields, VENDOR_METADATA_WITNESS and witnessUnnamedFields: the vendor-metadata witness its suite drives over recorded vendor bodies, which no inference door forwards",
  "packages/inference/src/backends/openai-compat/raw-tap.ts":
    "foldTap: the raw-response tap fold the witness suite drives over a scripted stream, which no inference door forwards; RESPONSES_ITEM_KINDS: the Responses output item types, which the vendor-literal conformance suite compares with the installed SDK's own modelled set",
  "packages/inference/src/backends/openai-compat/responses-dialect.ts":
    "RESPONSES_FRAME_HANDLING: the verdict per Responses frame type, whose forwarded and read members the vendor-literal conformance suite compares with the installed SDK's own modelled chunk set",
  "packages/inference/src/backends/anthropic-messages/events.ts":
    "EVENT_TYPES, CONTENT_BLOCK_TYPES and DELTA_TYPES: the Messages stream types the fetch seam lets through, which the vendor-literal conformance suite compares with the installed SDK's own chunk schema",
  "packages/inference/src/plan/structured.ts":
    "TOOL_EXAMPLES_PREFIX: the line that opens a tool's examples in its description, which the vendor-literal conformance suite compares with the installed SDK's own middleware default",
  "packages/inference/src/backends/openai-compat/model.ts":
    "sdkKeyOf and transportFactsOf: the key and transport facts the witness suite reads off a built model, which no inference door forwards",
  "packages/inference/src/backends/anthropic-messages/chat.ts":
    "reasoningFieldsWitness: the Anthropic reasoning-field witness the witness suite drives over a scripted reply, which no inference door forwards",
  "packages/inference/src/capability/sources/advertised/google.ts":
    "advertisedFromGoogle: the Google model-list reader its suite drives over recorded entries, which no inference door forwards",
  "packages/inference/src/capability/sources/advertised/openai-compat.ts":
    "advertisedFromOpenAiCompat: the OpenAI-compatible model-list reader its suite drives over recorded entries, which no inference door forwards",
  "packages/inference/src/backends/agent-sdk/catalog.ts": "DAEMON_LIST_LABEL: the label the agent-sdk daemon list names itself by in its skip line",
  "packages/inference/src/backends/wire/unmodelled-witness.ts":
    "MAX_WITNESSES_PER_TURN, MAX_WITNESS_NAME_LENGTH, MAX_LOGGED_WITNESSES, witnessBook and createWitnessLog: the limits a vendor-named key is cut at and the bounded sets its unit suite fills past them, which no inference door forwards",
  "packages/inference/src/backends/wire/chat-request-witness.ts":
    "CHAT_REQUEST_FIELDS, CHAT_REQUEST_WITNESS, ChatRequestField, HISTORY_MESSAGE_WITNESS, droppedReason and ownDropCode: the per-route field verdicts the walk suite checks each route's wire against, which no inference door forwards",
  "packages/inference/src/catalog/detect.ts":
    "detectServer, fetchProxyLane and proxyModelReady: the detection probes, the proxy lane read and the proxy readiness a suite drives through a scripted fetch, which no inference door forwards",
  "packages/inference/src/catalog/mirror.ts":
    "createMirror: the stored-snapshot read its suite drives over a seeded store, whose refusal of a row the schema cannot read falls back to a live fetch and which no inference door forwards; FAILED_WARM_HOLD_MS: how long a failed warm is answered from memory, which the hatch suite advances its clock past",
  "packages/inference/src/catalog/readers/google.ts":
    "fetchGoogleModels: the native Google list read its suite drives over a scripted page, whose per-row skip report no inference door forwards",
  "packages/inference/src/catalog/readers/openrouter.ts":
    "fetchOpenRouterCatalog and fetchOpenRouterUpstreams: the keyless catalog read and one model's per-upstream list, which its suites drive over scripted and recorded lists, whose per-row skip report and upstream list no inference door forwards",
  "packages/inference/src/capability/sources/advertised/openrouter.ts":
    "advertisedFromOpenRouter: the advertised tier's own statement over a catalog row and its upstream list, which its unit suite drives over recorded router answers. The door's leaves show only the folded value, and a curated row states the same refused tool-choice forms for Sonnet 5.5, so the door cannot pin this tier's statement",
  "packages/inference/src/roles/shared-catalog-reads.ts":
    "upstreamListEmptyLine and upstreamListUnansweredLine: the warn lines a model's per-upstream list writes when it names no upstream or does not answer, which the upstream-facts suite reads back from the log ring; SharedCatalogReads: the shared read verbs whose lack of a returned dial the dial suite asserts at the type level, which no inference door forwards",
  "packages/inference/src/roles/catalog-mirrors.ts":
    "CatalogMirrors: the mirrors a warm is built over, whose lack of a shared dial the dial suite asserts at the type level, which no inference door forwards",
  "packages/inference/src/resolve/coherence.ts":
    "selectRoute: the route a resolve describes for a row and a model kind, which the route-selection suite drives over stated provider rows because the incoherent pins it refuses are ones the connection write seam never stores, so no inference door reaches them",
  "packages/inference/src/resolve/embed.ts":
    "EMBED_INSTRUCTION_IGNORED: the warning an embed instruction earns on a model that is not instruction-aware, which the role client's log suite reads back",
  "packages/inference/src/roles/role-clients.ts":
    "EMBED_KNOB_DROPPED_LOG: the log message a dropped embed knob is written under, which the role client's log suite filters the ring by",
  "packages/inference/src/backends/openai-compat/server-refusals.ts":
    "CHAT_TEMPLATE_ROLES_REFUSAL: the refusal a chat template's role rejection is re-voiced as, which the side-generation suite reads on a summarize turn",
  "packages/inference/src/backends/http/fetch-json.ts":
    "SERVER_READ_TIMEOUT_MS: the deadline of a read that loads nothing, whose window the upstream-list suite fires to end a list that does not answer",
  "packages/inference/src/catalog/endpoint.ts":
    "fetchEndpointModels: the hosted and llama.cpp list read its suite drives over a scripted list, whose per-row unknown-modality report no inference door forwards",
  "packages/inference/src/catalog/readers/nanogpt.ts": "NANOGPT_DETAILED_PATH: the path of the NanoGPT list the live and scripted suites read the request by",
  "packages/inference/src/capability/sources/curated/loader.ts":
    "curatedRows: the curated rows a route and model read, whose winning cite the authored-row sampler suite compares with the fold's and which no inference door forwards apart from the folded capability",
  "packages/inference/src/capability/sources/measured/loader.ts":
    "measuredRows: the measured-row lookup its suite drives over a route key the shipped OpenRouter provider has no second route for, which no inference door forwards",
  "packages/inference/src/capability/sources/rows.ts":
    "ShippedRowInput: the authoring type of a shipped row, whose table-id `ids` the type suite holds every spelling of an id list against, which no inference door forwards",
  "packages/inference/src/capability/sources/models/openai.ts":
    "OPENAI_SPELLING, openAiIds and openAiIdsOf: the table reads the shipped-row type suite passes as its controls, which no inference door forwards",
  "packages/inference/src/identity/model-key.ts":
    "modelKeyOf, sameModel, findModel and findSiblingModel: the model-key fold its unit, property and mutation suites drive over every spelling, which no inference door forwards because nothing outside the package keys a model",
  "packages/inference/src/capability/sources/sibling-route/openrouter.ts":
    "SIBLING_ROUTE_CITE and siblingFromOpenRouter: the sibling-route whitelist and the cite it stamps, which its unit and mutation suites drive over catalog rows no shipped route lists and which no inference door forwards",
  "packages/inference/src/capability/record.ts":
    "CapabilityRecord, Cells, EmbeddingValues, Fact, GenerationFacts, GenerationValues, Members, RecordLeaf, RerankValues, Restatement, StageGuesses, StatedFact, attemptsAt, derive, leavesOf, restate, valuesOf and winnerAt: the record's type case, leaf walk, round-trip property, explain and mutation suites name the internal record, which no inference door forwards",
  "packages/inference/src/capability/explain.ts":
    "explainOf: the per-leaf explanation the explain suite drives over folded records, whose per-leaf view no inference door forwards",
  "packages/inference/src/capability/floor.ts":
    "suggestedTurns: the turn cells a curated row alone stated, which the turn-suggestion suite drives over a measured row no shipped route carries and which no inference door forwards; clampToServedWindow and clampToTrainedWindow: the window clamps the explain suite restates to read which leaves they name as guesses, which no inference door forwards",
  "packages/inference/src/capability/synthesize.ts":
    "synthesizeCapability: the fold the record and mutation suites drive over stated evidence, whose record no inference door forwards",
  "packages/inference/src/contract/capability.ts":
    "Evidence: the stated evidence the synthesize and cross-route suites hand the fold, which no inference door forwards because only the resolver gathers it",
  "packages/inference/src/plan/tokens.ts":
    "planTokenCount: the token-count planner its per-route suite reads the plan and its causes from, which the door shows only as a counter",
  "packages/inference/src/plan/media.ts":
    "GOOGLE_IMAGES, GoogleImagePlan, OPENAI_COMPAT_IMAGES, OpenAiCompatImagePlan, imageNormalizerFor, planImageRequest, requireImagePlan and toImageUrl: the image planner and its per-wire plan types its suite reads plans and refusals from, which no inference door forwards",
  "packages/inference/src/contract/agent-sdk-native.ts":
    "UNRECOGNIZED_SDK_VALUE: the member a terminal reason this SDK release does not name records, which the turn-failure suite asserts",
  "packages/inference/src/contract/chat.ts":
    "AGENT_CONTINUATION_PROMPT_STUB and AGENT_PROMPT_TAIL_JOINER: the prompt an agent-sdk turn sends with no trailing user row and the joiner of a multi-row tail, which the seed suite reads off the query prompt; carriesHistory, holdsSession, holdsTranscript and SessionWire: the production arm tests and session wires the resolved-connection factory narrows a fixture connection and its routes with, which no inference door forwards",
  "packages/inference/src/contract/identity.ts":
    "RouteScope: the route scope the identity type case proves is a record and never a string, which no inference door forwards",
  "packages/inference/src/contract/catalog-keys.ts":
    "endpointCatalogKey, endpointCatalogPrefix, endpointDetectKey, endpointTokensKey, endpointTokensPrefix and agentSdkCatalogKey: the store keys a row's model list, a detecting row's server answer, a token lookup and a daemon catalog sit under, which the detect, cancellation and key-spelling suites read back",
  "packages/inference/src/contract/errors.ts":
    "PROVIDER_ERROR_KINDS and SCHEMA_REJECTED_DETAIL: the provider error vocabulary and the detail a structured refusal carries",
  "packages/inference/src/contract/roles.ts":
    "imageRequestTimeoutMs and embedRequestTimeoutMs: the default request deadlines an image or task request waits, which the task-paths suite reads so its deadline case follows the production default, and which no inference door forwards",
  "packages/inference/src/contract/compose.ts":
    "ANTHROPIC_EFFORTS, ComposeRefusal, ComposedTurn, ConflictRow, ToolsOption, ToolsProposal and REPLAY_DROP_FIELD: the conflict row and the composed turn's shape the compose suites walk, and the history field an item-replay drop warning names, which no inference door forwards because only the backends compose a turn",
  "packages/inference/src/plan/compose.ts":
    "composeTurn, composeRefusalError, CONFLICT_ROWS, rowsFor, rowMatches, fallbackWarning and ComposeAsk: the axis composer and its conflict table, which each row case, the completeness property and the mutation target drive, and which no inference door forwards because only the backends compose a turn; prefillFitFor: the stamp-beside-tools fact one route answers, which the door asks through turnRouteOf only",
  "packages/inference/src/roles/attachment-fit.ts":
    "attachmentVerdictOf and attachableTypesOf: what one route does with each attachment type, which the attachment suites drive per route and which no door forwards, because a caller asks them of the route its turn is sent on through turnRouteOf",
  "packages/inference/src/roles/chat-rounds.ts":
    "carriesOfferedTools: whether one route carries offered tools, which the round and turn-route suites read per route and which no door forwards, because a caller asks it of the route its turn is sent on through turnRouteOf",
  "packages/inference/src/route/select.ts":
    "chooseRoute, routedChatRequest, routeRefusalError and RouteChoice: the route selector its completeness property and mutation target drive over each offered route, which no inference door forwards because only the executor chooses a route",
  "packages/inference/src/contract/resolved.ts":
    "onRoute and OfferedRoute: a connection addressed by one of its offered routes, which the selector property composes each route through; AddressOn, OfferedRoutes, ResolvedBase and UnpinnedRoutes: the wire address and route shapes the resolved-connection factory builds a fixture connection from; no inference door forwards either",
  "packages/inference/src/plan/cache.ts":
    "AUTOMATIC_UNSUPPORTED_WARNING, AUTOMATIC_REPLACES_MANUAL_WARNING, APP_MARKERS_UNSUPPORTED_WARNING, DISABLE_IMPLICIT_UNSUPPORTED_WARNING, REPLAY_UNSUPPORTED_WARNING, CUSTOM_RETENTION_UNDOCUMENTED_WARNING, CUSTOM_RETENTION_OWNS_WARNING, RETENTION_UNDOCUMENTED_WARNING, fixedRetentionWarning and unusableReplayTtlWarning: the cache-control warnings the cache policy suite asserts per route, which no inference door forwards",
  "packages/inference/src/backends/http/wire-literals.ts":
    "ERROR_BODY_LIMIT: how much of a failed reply's body the wrapped fetch hands the SDK, which the error-body suite cuts a larger reply at and which no inference door forwards",
  "packages/inference/src/backends/wire/embedding-input.ts":
    "DOC_INSTRUCTION and QUERY_INSTRUCTION: the cookbook instructions the chatml scaffold writes around an embedded input, which the embed wire cases read to state the prompt a model receives and which no inference door forwards",
  "packages/inference/src/plan/reasoning.ts":
    "planReasoning, MANDATORY_REPLAY_WARNING, channelRefusal and effortDroppedMessage: the reasoning planner whose suite pins each chat api's spelling, and the warning and refusal words it writes, which no inference door forwards because only compose and the agent-sdk backend plan reasoning",
  "packages/inference/src/plan/tools.ts":
    "planParallelControl, planTools, noToolToForceReason and ToolsAsk: the tools planner whose suite pins each wire's tool carriage and parallel switch, and the refusal it writes for a forced choice with no tool, which no inference door forwards because only compose and the forced round plan tools",
  "packages/inference/src/plan/sampling.ts":
    "SamplingValues, SpelledSampling, planSampling, samplerBodyKeys and spellSampling: the sampling planner, its writer and their shapes, whose suite pins each chat api's carriage, which no inference door forwards because only compose and the backends plan and spell samplers",
  "packages/inference/src/plan/turns.ts":
    "planTurns, planItemReplay, userOwnedBodyKeys, userDecidesTemplateKwarg, agentSdkTurn, NATIVE_PREFILL_REFUSED and TurnsAsk: the turns planner whose suite pins each chat api's trailing-row plan and the refusal it writes, which no inference door forwards because only compose and the agent-sdk backend plan a turn",
  "packages/inference/src/contract/resolve.ts":
    "ADAPTIVE_DEFAULT_EFFORT: the effort an adaptive model runs at when a turn states none, which the Claude matrix suite reads off the request a turn sends",
  "packages/inference/src/contract/catalog-dial.ts":
    "CatalogDial: the dial every catalog reader takes in place of a fetch and a signal, which a reader suite mints over its scripted host and the warm-dial type suite holds nominal; no inference door forwards it",
  "packages/inference/src/contract/catalog.ts":
    "DetectArgs and Mirror: the reader arguments and the warm signature the warm-dial type suite holds to the handed dial, which the inference door does not re-export",
  "packages/inference/src/contract/runtime.ts":
    "DetectedServer, EndpointModel and endpointModelsSchema: the answer shape a detection suite's fixtures name and the stored-snapshot schema the mirror suite reads a seeded snapshot through, which the inference door does not re-export",
  "packages/inference/src/backends/agent-sdk/wire-read.ts": "assertSdkMessageRead: the parser's malformed-fields refusal, whose class no door forwards",
  "packages/inference/src/backends/dispatch-copy.ts":
    "unwiredWireMessage: the words the dispatcher refuses a task on an unserved wire with, which the runtime-absent suite asserts",
  "packages/inference/src/contract/wire-vocabulary.ts":
    "INVALID_ENCRYPTED_CONTENT_CODE: the vendor refusal code the Responses runner resends on, which the scripted vendor answers with and no inference door forwards",
  "packages/server/src/domain/automation/substrate/index.ts":
    "AUTOMATION_SUGGESTION_SUMMARY_MAX, GLOBAL_VARIABLE_MACRO_KEYS_MAX and GLOBAL_VARIABLE_TURN_WRITES_MAX: the constants its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/buddy/substrate/check.ts":
    "catalogKeyGaps and catalogServedGaps: the functions its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/buddy/substrate/index.ts":
    "BUDDY_DRAWN_PETS_MAX, BUDDY_MOOD_DECAY_MS, BUDDY_MOOD_HOLD_MS, BUDDY_PLUGIN_ITEM, BUDDY_REACTION_FORMAT_NAME, BUDDY_RULE_PROPOSAL_FIELD_TEACHING, buddyPackLines, buddyRuleProposalFieldSchemas, buddySettingsReference and creaturePose: the constants, functions and schemas its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/buddy/substrate/teaching.ts":
    "RULE_ACTION_TEACHING, RULE_TRIGGER_TEACHING and automationBudgetTeaching: the constants and functions its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/character/substrate/registrations.ts":
    "pluginCardStateKey: the function its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/chat/substrate/bus.ts":
    "REGEX_NOT_APPLIED_NAMED_MAX: the constant its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/chat/substrate/member-projection.ts":
    "projectViewForMember: the function its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/chat/substrate/memory-view.ts":
    "memoryOffReason and memoryViewStatus: the functions its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/chat/substrate/prose.ts":
    "PRESET_FORMAT_SLOT_IDS: the constant its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/chat/substrate/regex-tiers.ts":
    "characterRegexTierKey: the function its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/databank/contract/errors.ts":
    "SCRAPE_FAILED_OP_CODE: the constant its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/export/substrate/st-export.ts":
    "ST_EXPORT_REPORT_FILE: the constant its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/imagery/substrate/index.ts":
    "IMAGERY_GENERATE_IMAGE_TOOL_NAME, IMAGERY_NEGATIVE_SLOT_ID, resolveImageryCaption and resolveImageryTemplate: the constants and functions its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/import/substrate/index.ts":
    "STAGED_UPLOAD_OUTDATED: the constant its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/notifications/substrate/index.ts":
    "mutedNotificationTypes and resolveNotificationDelivery: the functions its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/plugin/substrate/host-v1.ts":
    "PLUGIN_LORE_ENTRIES_PER_BOOK_MAX: the constant its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/preset/substrate/portability.ts":
    "PRESET_IMPORT_ACCEPTS: the constant its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/settings/codec/user-settings.ts":
    "parseUserSettings and userSettingsConfig: the functions its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/settings/substrate/index.ts":
    "APP_SETTINGS_SCHEMA_VERSION, DEFAULT_BUDDY_IDLE_CEILING_MINUTES and PORTABLE_USER_SETTINGS_ITEM: the constants its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/share/substrate/index.ts":
    "SIGN_IN_SWITCH_CODES: the constant its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/stats/substrate/index.ts":
    "STATS_REBUILD_ATTEMPTS: the constant its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/word-lists/contract/errors.ts":
    "WORD_LIST_REFUSAL_CODE: the constant its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/workloads/substrate/admission.ts":
    "WORKLOAD_REFUSAL_CODE and WORKLOAD_RESULT_INVALID_REASON: the constants its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/workloads/substrate/params.ts":
    "startWorkloadEnvelope: the plain start envelope the wire-start suite compares the wire envelope against, which no door forwards because only the workloads module parses with it",
  "packages/server/src/domain/workloads/substrate/views.ts":
    "workloadResultSchemaOf: the function its suites assert, read from this home because no door forwards it",
  "packages/inference/src/plan/features.ts": "ECHO_SPELLINGS: the constant its suites assert, read from this home because no door forwards it",
  "packages/inference/src/plan/override.ts": "declaredParamValueOf: the function its suites assert, read from this home because no door forwards it",
  "packages/inference/src/plan/providers.ts": "builtinImageBaseUrl: the function its suites assert, read from this home because no door forwards it",
  "packages/inference/src/plan/server-fact.ts": "refusedFieldFact: the function its suites assert, read from this home because no door forwards it",
  "packages/inference/src/plan/wire-limits.ts":
    "describeWireSchemaViolation and effectiveStructuredLimits: the functions its suites assert, read from this home because no door forwards them",
  "packages/server/src/domain/chat/substrate/usage.ts": "costUsageOf: the function its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/connection/substrate/connection.ts":
    "mintConnectionLabel: the function its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/connection/substrate/modelled-knobs.ts":
    "paramKeyOwner: the function its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/connection/substrate/override.ts":
    "hostedServerParamsText: the function its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/connection/substrate/server-fact.ts":
    "withServerFix: the function its suites assert, read from this home because no door forwards it",
  "packages/server/src/domain/embeddings/substrate/embed-space-facts.ts":
    "spaceMoveOf: the function its suites assert, read from this home because no door forwards it",
} as const satisfies Readonly<Record<string, string>>;
const TEST_CONSTANT_HOME_PATHS = [exactPathPattern(Object.keys(TEST_CONSTANT_HOMES))];
// The suites that import a production constant or verb from another module's door (Spine-Testing §9 imports constants
// from their home): each line names what it imports and why the suite needs it. No wire carries any of them.
const SERVER_TEST_REACHES = {
  // A card's embedded book runs through world-info's lore entry mapper, and an entry with no title reads as its constant.
  "tests/server/domain/character/codec/card-codec.contract.test.ts": {
    "domain/world-info": "UNTITLED_LORE_ENTRY_TITLE: the title an entry with no comment, name or key reads as",
  },
  // A structured state round's payload rides one named field, and the ledger suites script that round's reply.
  "tests/server/domain/embeddings/persistence/credential-authority-audits.suite.int.test.ts": {
    "domain/rpg": "RPG_STATE_CHANGES_FIELD: the payload field a scripted structured state round answers under",
  },
  "tests/server/domain/embeddings/persistence/runtime-caller-ledgers.suite.int.test.ts": {
    "domain/rpg": "RPG_STATE_CHANGES_FIELD: the payload field a scripted structured state round answers under",
  },
  // A hand-built media resolver admits another member's picture only when its owner is enabled, which sessions answers.
  "tests/server/domain/chat/persistence/attachment-origin-links.int.test.ts": {
    "domain/sessions": "createResolveUserEnabled: the disabled-account read compose hands the media resolver",
  },
  "tests/server/domain/chat/verbs/media-and-imagery-authority.int.test.ts": {
    "domain/sessions": "createResolveUserEnabled: the disabled-account read compose hands the media resolver",
  },
  // The claim-ordering suite covers every claiming family, and the rpg family's refusal carries rpg's own code.
  "tests/server/domain/chat/verbs/claim-after-refusal.suite.int.test.ts": {
    "domain/rpg": "RPG_OP_CODES: the already-a-game refusal the rpg family's claim case asserts",
  },
  // A rule's image size must reach the provider as the preset's dimensions, which imagery owns.
  "tests/server/domain/automation/engine/dispatch.int.test.ts": {
    "domain/imagery": "SIZE_PRESETS: the dimensions a size preset puts on the provider request",
  },
  // The approval suite tunes a row that moved, and the stale refusal it asserts is the update door's own words.
  "tests/server/domain/buddy/verbs/apply-proposals.int.test.ts": {
    "domain/automation": "STALE_RULE_FINGERPRINT: the words a tune that names a moved row is refused with",
  },
  // A search that fails for an unrelated reason answers the wire with the fixed fault sentence, which the transport owns.
  "tests/server/domain/search/verbs/space-binding-lookup.int.test.ts": {
    "transport/trpc": "UNCLASSIFIED_FAULT_MESSAGE: the words the error formatter sends for every unclassified throw",
  },
  // A host who hands the seat off mid-invocation meets chat's host gate, and the guest sees that gate's error class.
  "tests/server/domain/plugin/substrate/guest-room-reads.suite.int.test.ts": {
    "domain/chat": "ChatOperationError: the refusal the host gate raises for a handed-off installer",
  },
  // The SillyTavern export leaves out what the zip writer would refuse, so its bounds suite needs the writer's own caps.
  "tests/server/domain/import/persistence/export-sillytavern-bounds.int.test.ts": {
    "domain/export": "ST_EXPORT_REPORT_FILE: the constant the case asserts",
    "infra/storage": "ZIP_WRITE_LIMITS: the entry count past which the zip writer refuses an archive",
  },
  // A space-moving write whose stored key no longer opens fails as the credentials domain's own decrypt refusal.
  "tests/server/domain/connection/persistence/embed-space-fault.int.test.ts": {
    "domain/credentials": "CREDENTIALS_OP_CODES: the code the decrypt refusal carries into the connection write",
  },
  // A staged upload's life ends at a boot, and the boot sweep removes the zip extractor's directories by their name.
  "tests/server/domain/import/persistence/import-staging-lifetime.int.test.ts": {
    "entry/boot": "reclaimLocksOnBoot: the boot step the sweep runs in",
    "infra/storage": "ZIP_STAGING_PREFIX: the name an extraction directory carries",
  },
  // A buddy build that dies with its process is re-queued by the boot step and continued by its rerun, and a cancelled
  // build's js guest is answered as cancelled on the broker channel.
  "tests/server/domain/buddy/verbs/build.int.test.ts": {
    "domain/settings": "DEFAULT_BUDDY_IDLE_CEILING_MINUTES: the constant the case asserts",
    "entry/boot": "reclaimLocksOnBoot: the boot step a restart runs",
    "infra/plugin-host": "PLUGIN_INVOCATION_ENDED_PARKED: the broker's answer for a guest whose caller cancelled it",
  },
  // A guest whose own slow calls outlast the host-call bound must still be charged its own error, so the suite paces
  // its remote end against that bound.
  "tests/server/domain/plugin/substrate/failure-kind-log.int.test.ts": {
    "infra/plugin-host": "HOST_FN_DEADLINE_MS: the host-call bound two slow answers in a row outlast",
  },
  // Each cross-owner boot verb must refuse a plain handle cast to the boot grant before a row moves (D335).
  "tests/server/entry/boot/persistence/forged-boot-grant.int.test.ts": {
    "domain/automation": "migratePluginToolWireNames: a cross-owner boot verb",
    "domain/character": "backfillPluginProvenance: a cross-owner boot verb",
    "domain/chat":
      "hasRedeemableInvite, migrateHandoffOfferVocab, migratePluginToolWireNames, reclaimChatLocksOnBoot and repairStaleJoinSeq: cross-owner boot verbs",
    "domain/credentials": "hasSealedCredentials: a cross-owner boot verb",
    "domain/plugin": "listEnabledAcrossOwners and readInstalledPluginSlugs: cross-owner boot verbs",
    "domain/preset": "migrateProseSlotVocab: a cross-owner boot verb",
    "domain/sessions": "createListSeedAccountIds and createSettleSessionSecret: cross-owner boot verbs",
    "domain/settings": "ensureSeedThemes and healLegacyBackgroundPins: cross-owner boot verbs",
    "domain/workloads": "reclaimInFlightOnBoot: a cross-owner boot verb",
  },
  // A reader that skips a room an import is still landing is proven against a room of several landing stages, sized by
  // the chat import's own stage bound.
  "tests/server/entry/boot/persistence/import-landing-sweep.int.test.ts": {
    "domain/chat": "LANDING_STAGE_ROWS: the rows one landing stage commits and one cleanup chunk deletes",
  },
  "tests/server/foundation/observability/debug/persistence/import-landing-list.int.test.ts": {
    "domain/chat": "LANDING_STAGE_ROWS: the rows one landing stage commits",
  },
  "tests/server/domain/world-info/persistence/import-landing-reach.int.test.ts": {
    "domain/chat": "LANDING_STAGE_ROWS: the rows one landing stage commits",
  },
  "tests/server/domain/stats/persistence/import-landing-reads.int.test.ts": {
    "domain/chat": "LANDING_STAGE_ROWS: the rows one landing stage commits",
  },
  "tests/server/domain/discovery/persistence/import-landing-reads.int.test.ts": {
    "domain/chat": "LANDING_STAGE_ROWS: the rows one landing stage commits",
  },
  "tests/server/domain/import/persistence/import-stats-equal-rebuild.int.test.ts": {
    "domain/chat": "LANDING_STAGE_ROWS: the rows one landing stage commits",
  },
  "tests/server/domain/import/persistence/large-chat-yields.int.test.ts": {
    "domain/chat": "LANDING_STAGE_ROWS: the most rows one landing stage commits between two turns of the loop",
  },
  "tests/server/domain/import/persistence/large-chat-translation-yields.int.test.ts": {
    "domain/chat": "LANDING_STAGE_CHARS: the most text one landing stage carries, which floors the turns the write takes before its room lands",
  },
  "tests/server/domain/sessions/persistence/users.int.test.ts": {
    "domain/admin": "ADMIN_OP_CODES: the refusals of the admin SSO link claim, which binds a sessions-owned row",
  },
  "tests/server/domain/sessions/role-policy-config.int.test.ts": {
    "domain/admin": "ADMIN_OP_CODES: the handle refusal the admin create verb raises under the sessions role policy",
  },
  "tests/server/domain/assets/persistence/materialization-boundaries.int.test.ts": {
    "domain/chat": "CHAT_OP_CODES: the refusal the settings background materialization raises through the chat-owned code table",
  },
  // The seeded-background rewrite runs the card and room halves the composition root injects beside settings' own.
  "tests/server/domain/settings/persistence/unreadable-settings-rewrite.int.test.ts": {
    "domain/character": "migrateSeededCardBackgrounds: the card half of the rewrite the composition root injects",
    "domain/chat": "migrateSeededRoomBackgrounds: the room half of the rewrite the composition root injects",
  },
  "tests/server/domain/settings/persistence/seed-ledger-tags.int.test.ts": {
    "domain/character": "DEFAULT_CHARACTER_CARDS: the authored tag list is the expected set the seeded card's tag rows must equal",
  },
  "tests/server/entry/boot/boot-secrets.int.test.ts": {
    "foundation/data-layout": "SECRET_FILE_NAMES: the suite plants and removes the boot secret files by their production names",
  },
  "tests/server/entry/boot/disclaimer.test.ts": {
    "foundation/env":
      "resolveBindPosture, resolveOwnerFallbackPeers and the posture inputs: no testkit door resolves a bind or owner-peer posture, and the block takes those resolved values",
  },
  "tests/server/entry/boot/persistence/migrate-data-layout.int.test.ts": {
    "foundation/data-layout":
      "DATA_LAYOUT_DIRS, LEGACY_ENTRIES and DB_FILE_NAME: the legacy names, their targets and the layout directories exist only in this module, and no testkit door supplies them",
  },
  "tests/server/entry/boot/persistence/unreadable-settings-boot.int.test.ts": {
    "foundation/data-layout": "DATABASE_URL_KEY: the env key the spawned server entry reads its database location from",
  },
  "tests/server/foundation/env/record/floor-defaults.test.ts": {
    "foundation/data-layout":
      "resolveDataLayout and LEGACY_ENTRIES: the record's slots are compared with an independent resolution, which no testkit door offers, and a keyed legacy entry exists only in the table",
  },
  // The CSRF suite walks the tRPC mount at a real mutation of the production router.
  "tests/server/entry/http/csrf-route-coverage.int.test.ts": {
    "transport/trpc": "appRouter: the production router whose first input-parsing mutation the suite walks",
  },
  "tests/server/entry/http/production-debug-posture.int.test.ts": {
    "foundation/env": "DEBUG_TOKEN_ENV: the secret env key the posture suite sets, which no testkit door names",
  },
  "tests/server/entry/lifecycle.int.test.ts": {
    "infra/network": "SHUTDOWN_MESSAGES: the stage lines a real shutdown logs, which the stack drain verdict reads too",
  },
  "tests/server/entry/boot/identity-ownership.int.test.ts": {
    "foundation/data-layout": "SECRET_FILE_NAMES: the suite plants the boot secret files by their production names",
  },
  "tests/server/entry/boot/secret-boot-process.int.test.ts": {
    "foundation/data-layout":
      "DATA_LAYOUT_DIRS, SECRET_FILE_NAMES and DATABASE_URL_KEY: the suite plants the session keyfile and the database key by their production names",
    "foundation/env": "APP_SECRET_ENV_KEYS: the boot scrub's own list, which the suite plants and then looks for in a child's env",
  },
  "tests/server/entry/reset-owner-password.int.test.ts": {
    "foundation/data-layout":
      "DATA_LAYOUT_DIRS, DB_FILE_NAME, SECRET_FILE_NAMES and INITIAL_PASSWORD_FILE_NAME: the suite finds the database, the session keyfile and the reset's password file by their production names",
    "foundation/env": "LOCAL_INITIAL_PASSWORD_ENV: the suite boots the server with the password its owner later forgets",
  },
  "tests/server/foundation/env/host-env-allowlist.int.test.ts": {
    "foundation/data-layout": "SESSION_SECRET_ENV: the suite plants the session secret in the host env by its production name",
  },
  "tests/server/foundation/env/record/secret-file.int.test.ts": {
    "foundation/data-layout": "DATABASE_URL_KEY: the suite plants the database key by its production name",
  },
  "tests/server/foundation/env/record/env-name-case.test.ts": {
    "foundation/data-layout": "DATABASE_URL_KEY: the suite sets the database key in another letter case and reads it back",
  },
  "tests/server/foundation/env/record/child-refused-names.test.ts": {
    "foundation/data-layout": "DATABASE_URL_KEY: the suite plants the database key in each letter case the child environment refuses",
  },
  "tests/server/foundation/observability/bug-report-diagnostics.test.ts": {
    "foundation/data-layout": "DATABASE_URL_KEY: the suite sets the database key by its production name",
  },
  "tests/server/foundation/observability/debug/bug-report-child-env.int.test.ts": {
    entry: "SERVER_NODE_FLAGS: the suite boots the real entry, which refuses to start without them",
  },
  "tests/server/entry/compose/share-acme.int.test.ts": {
    "foundation/data-layout": "IP_CERTIFICATE_FILE_NAMES: the suite reads and corrupts the stored certificate files by their production names",
  },
  "tests/server/entry/compose/share-graph.int.test.ts": {
    "infra/relay": "RELAY_STOP_GRACE_MS: the suite advances the scheduler by exactly the relay's own stop grace",
  },
  "tests/server/entry/compose/scoped-timers.int.test.ts": {
    "domain/plugin": "pluginMacroName: no wire lists a plugin's registered macros, so the suite names the token by the plugin domain's own rule",
  },
  // The broker-loss holds are judged on a stepped clock while the parent's production timers run beside it.
  "tests/server/infra/plugin-host/persistence/broker-liveness.int.test.ts": {
    "infra/timers": "systemTimers: the production timers that run beside the stepped clock the broker-loss holds are judged on",
  },
  "tests/server/infra/plugin-host/persistence/cancel-strikes.int.test.ts": {
    "domain/plugin": "PLUGIN_CRASH_DISABLE_THRESHOLD: the strikes that repeated parked cancels must reach to disable the plugin",
  },
  // A stuck Worker must end before the parent's command timeout fires on production timers, and a lost broker must
  // never add up to a disable.
  "tests/server/infra/plugin-host/stuck-worker.int.test.ts": {
    "domain/plugin": "PLUGIN_CRASH_DISABLE_THRESHOLD: the strikes a lost broker's refusals must never reach",
    "infra/timers": "systemTimers: the production timers the parent's command timeout runs on",
  },
  "tests/server/domain/automation/substrate/fact-resolver.test.ts": {
    "domain/buddy": "RULE_TRIGGER_TEACHING: the constant the case asserts",
  },
  "tests/server/domain/buddy/verbs/companion.int.test.ts": {
    "domain/settings": "parseUserSettings: the function the case asserts",
  },
  "tests/server/domain/chat/engine/core-rpg-window.int.test.ts": {
    "domain/rpg": "RPG_NO_CHANGES_TOOL: the constant the case asserts",
  },
  "tests/server/domain/chat/verbs/story-text-literal.int.test.ts": {
    "domain/rpg": "RPG_NO_CHANGES_TOOL: the constant the case asserts",
  },
  "tests/server/domain/chat/verbs/turn-rpg-physical.ts": {
    "domain/rpg": "RPG_NO_CHANGES_TOOL: the constant the case asserts",
  },
  "tests/server/domain/import/persistence/export-sillytavern-left.int.test.ts": {
    "domain/export": "ST_EXPORT_REPORT_FILE: the constant the case asserts",
  },
  "tests/server/domain/import/persistence/export-sillytavern-owners.int.test.ts": {
    "domain/export": "ST_EXPORT_REPORT_FILE: the constant the case asserts",
  },
  "tests/server/domain/import/persistence/export-sillytavern.int.test.ts": {
    "domain/export": "ST_EXPORT_REPORT_FILE: the constant the case asserts",
  },
  "tests/server/domain/import/persistence/import-stats-starved.int.test.ts": {
    "domain/stats": "STATS_REBUILD_ATTEMPTS: the constant the case asserts",
  },
  "tests/server/domain/import/persistence/preset-file-door-unrecognised.int.test.ts": {
    "domain/preset": "PRESET_IMPORT_ACCEPTS: the constant the case asserts",
  },
  "tests/server/domain/import/persistence/st-power-user-appearance.int.test.ts": {
    "domain/export": "ST_EXPORT_REPORT_FILE: the constant the case asserts",
  },
  "tests/server/domain/plugin/substrate/atlas-library-marker.suite.int.test.ts": {
    "domain/character": "pluginCardStateKey: the function the case asserts",
  },
  "tests/server/domain/plugin/substrate/prompt-transform-abort.int.test.ts": {
    "domain/chat": "PROMPT_TRANSFORM_MEMBER_REFUSAL_COPY: the constant the case asserts",
  },
  "tests/server/domain/plugin/verbs/trial-run.int.test.ts": {
    "domain/character": "pluginCardStateKey: the function the case asserts",
  },
  "tests/server/domain/settings/codec/notification-delivery.contract.test.ts": {
    "domain/notifications": "mutedNotificationTypes and resolveNotificationDelivery: the functions the case asserts",
  },
  "tests/server/domain/stats/persistence/retained-economic-witness.suite.int.test.ts": {
    "domain/rpg": "RPG_NO_CHANGES_TOOL: the constant the case asserts",
  },
  "tests/server/entry/http/_body-limit-inputs.ts": {
    "domain/chat": "CARD_FRAME_MINT_BODY_MAX_BYTES: the constant the case asserts",
    "domain/plugin": "PLUGIN_FRAME_MINT_BODY_MAX_BYTES: the constant the case asserts",
  },
  "tests/server/entry/http/asset-kind-admission.int.test.ts": {
    "domain/assets": "ASSET_UPLOAD_KINDS: the constant the case asserts",
  },
  "tests/server/entry/http/export-unreadable-settings.int.test.ts": {
    "domain/settings": "PORTABLE_USER_SETTINGS_ITEM: the constant the case asserts",
  },
  "tests/server/entry/http/frame-handle-store-ceilings.int.test.ts": {
    "domain/chat": "cardFrameUrl: the function the case asserts",
  },
  "tests/server/infra/plugin-host/heap-growth.int.test.ts": {
    "domain/character": "pluginCardStateKey: the function the case asserts",
  },
  "tests/server/transport/trpc/routers/chat-reattribute-messages.int.test.ts": {
    "domain/chat": "REATTRIBUTE_MESSAGES_MAX: the constant the case asserts",
  },
  "tests/server/transport/trpc/stream/regex-not-applied-host-warning.int.test.ts": {
    "domain/chat": "REGEX_NOT_APPLIED_NAMED_MAX: the constant the case asserts",
  },
} as const satisfies Readonly<Record<string, Readonly<Record<string, string>>>>;

// From the first dot of the last segment, so `.int.test.ts` goes whole: generated rule names read the bare suite.
function withoutExtension(path: string): string {
  const name = path.lastIndexOf("/") + 1;
  const dot = path.indexOf(".", name);
  return dot === -1 ? path : path.slice(0, dot);
}

function serverTestMirrorRules(): IForbiddenRuleType[] {
  const reachers = Object.keys(SERVER_TEST_REACHES).map((path) => `^${RegExp.escape(path)}$`);
  const mirror = (name: string, comment: string, from: string, own: string): IForbiddenRuleType[] => [
    {
      name,
      comment,
      severity: "error",
      from: { path: from, pathNot: reachers },
      to: { path: SRV, pathNot: [own, SERVER_TEST_PRIMITIVES, CODEC_DOOR], dependencyTypesNot: ["type-only", "type-import"] },
    },
    // A listed suite gets its own copy of the rule with its mirror spelled out and its named modules added. Each copy
    // needs its own name: `extends` merges forbidden rules by name, so a second rule of one name replaces the first.
    ...Object.entries(SERVER_TEST_REACHES).flatMap(([path, modules]): IForbiddenRuleType[] => {
      const groups = new RegExp(from, "u").exec(path);
      if (groups === null) {
        return [];
      }
      const mirrored = own.replaceAll(/\$(\d)/gu, (_, index: string) => RegExp.escape(groups[Number(index)] ?? ""));
      return [
        {
          name: `${name}-listed-${withoutExtension(path.replace(/^tests\/server\//u, "")).replaceAll("/", "-")}`,
          comment,
          severity: "error",
          from: { path: `^${RegExp.escape(path)}$` },
          to: {
            path: SRV,
            pathNot: [mirrored, SERVER_TEST_PRIMITIVES, CODEC_DOOR, ...Object.keys(modules).map((module) => `${SRV}${RegExp.escape(module)}/`)],
            dependencyTypesNot: ["type-only", "type-import"],
          },
        },
      ];
    }),
  ];
  return [
    ...mirror(
      "tests-server-mirror-own-module",
      "A suite under tests/server/<tier>/<name>/ runs only its own module and the primitives; other production reaches it through the composed root.",
      SERVER_TEST_OWN_MODULE,
      `${SRV}$1/$2/`,
    ),
    ...mirror(
      "tests-server-mirror-own-tier",
      "An entry suite, or a suite directly under its tier, runs only that tier and the primitives.",
      SERVER_TEST_OWN_TIER,
      `${SRV}$1/`,
    ),
    {
      name: "tests-server-front-doors-only",
      comment: "A server suite enters a module through its door.",
      severity: "error",
      from: { path: "^tests/server/", pathNot: "\\.test-d\\.ts$" },
      to: { path: `${SRV}(?!domain/)`, pathNot: [...SERVER_DOORS, ...TEST_CONSTANT_HOME_PATHS] },
    },
    {
      name: "tests-server-type-contracts-own-internals",
      comment: "A .test-d.ts type contract may name its own module's internal types; every other module enters through its door.",
      severity: "error",
      from: { path: `${SERVER_TEST_OWN_MODULE}.*\\.test-d\\.ts$` },
      to: { path: `${SRV}(?!domain/)`, pathNot: [...SERVER_DOORS, `${SRV}$1/$2/`] },
    },
    {
      name: "tests-server-type-contracts-tier-doors",
      comment: "An entry or tier-level .test-d.ts type contract names only door types; no internal file of any module.",
      severity: "error",
      from: { path: `${SERVER_TEST_OWN_TIER}.*\\.test-d\\.ts$` },
      to: { path: `${SRV}(?!domain/)`, pathNot: [...SERVER_DOORS, ...TEST_CONSTANT_HOME_PATHS] },
    },
  ];
}

// A suite under tests/<pkg>/ runs production only from its package's cake (CAKE), and enters every package through
// a subpath its exports map declares. Kit, contracts, db, inference and workbench mirror their package as one module: the exports
// map is the door. A client suite under tests/client/features/<name>/, its stories included, runs only its own
// feature's door and the client's other exported doors; a client tier suite runs no feature door. Another feature
// reaches a story through the registries `@orb/testkit/browser` composes. A type-only import of any door stays legal.
const SOURCE = "^packages/[^/]+/src/";
const PACKAGE_DOORS = [
  exactPathPattern([
    ...exportedDoors("client", clientPackage.exports),
    ...exportedDoors("contracts", contractsPackage.exports),
    ...exportedDoors("db", dbPackage.exports),
    ...exportedDoors("inference", inferencePackage.exports),
    ...exportedDoors("kit", kitPackage.exports),
    ...exportedDoors("server", serverPackage.exports),
    ...exportedDoors("ui", uiPackage.exports),
    ...exportedDoors("workbench", workbenchPackage.exports),
  ]),
];
const TEST_TYPE_CONTRACT = "\\.test-d\\.ts$";
const RUNTIME_ONLY: DependencyType[] = ["type-only", "type-import"];
// The suites that run a file no door of their cake admits, each line naming the file and why. A feature-private pure
// model stays off its door because a door forwards only what production consumes through it (`pnpm knip:prod`).
const PACKAGE_TEST_REACHES = {
  "tests/contracts/chat/content-policy.contract.test.ts": {
    "packages/contracts/src/chat/content-blocks.ts":
      "messageContentBlockSchema: the case parses stored blocks through the schema the send verb reads, which no production caller imports through the chat door",
  },
  "tests/db/schema/chat-freeze-provenance.repo.int.test.ts": {
    "packages/server/src/entry/boot/index.ts":
      "runBootMigrations: the case proves boot backs up the pre-migration file before the provenance rebuild, and only the persistence tier may seed that schema",
  },
  "tests/db/schema/regex-two-axis.repo.int.test.ts": {
    "packages/server/src/entry/boot/index.ts":
      "runBootMigrations: the case proves boot names every script migration 0020 rewrites, and only the persistence tier may seed the old shape",
    "packages/server/src/foundation/observability/index.ts": "createLogger: the boot lines are read off the logger's own ring",
  },
  "tests/db/client/traced-client-spans.int.test.ts": {
    "packages/server/src/foundation/observability/index.ts":
      "wrapDbClient: the client wrapper createDb takes, proven through native close; the raw queries it traces are persistence-tier reads",
    "packages/server/src/foundation/observability/tracing.ts": "getTraceByRequestId: the trace ring read that shows the wrapped client's spans",
  },
  "tests/client/dev/agent-buddy/trace-read.dom.test.ts": {
    "packages/client/src/dev/agent-buddy/index.ts":
      "buildAgentBuddy: the dev bridge's `__orb.buddy(workloadId, limit?)` read is assembled at the app root and has no public door by design (the lib barrel omits the dev leaves), so its own test enters the module directly to prove the id parse, the refusal answer and the branded id the port receives",
  },
  "tests/client/features/auth/components/pending-join-fixtures.ts": {
    "packages/contracts/src/chat/roster.ts":
      "JOIN_UNAVAILABLE_CODE and ACCOUNT_EXISTS_CODE: the refusal codes the pending-join story answers with, which no contracts door forwards",
  },
  "tests/client/features/character/components/bulk-remove-refusal.ct.tsx": {
    "packages/db/src/index.ts":
      "characters: the table a storage trigger refuses one card's delete on, so the case runs the server's own per-card failure; no client door reaches the database",
  },
  "tests/client/features/plugin/native-guest-protocol.ct.tsx": {
    "packages/client/src/lib/plugin-ui-guest-protocol.ts":
      "UI_GUEST_BUDGETS.eventCpuMs: a case holds a host call past one event's CPU budget, and the lib door forwards only the walls that sum it",
  },
  "tests/client/features/character/lib/facet-fill.dom.test.ts": {
    "packages/client/src/features/character/lib/character-card-facets.ts": "facetFillState and CHARACTER_CARD_FACET_IDS: the feature-private facet model",
    "packages/client/src/features/character/lib/character-card-form-model.ts": "DEFAULT_CHARACTER_CARD_FORM: the empty form the facet model reads",
  },
  "tests/client/features/credentials/lib/include-body-overrides.dom.test.ts": {
    "packages/client/src/features/credentials/lib/connection-editor-model.ts":
      "parseIncludeBody and INCLUDE_BODY_SHAPE_REASON: the feature-private overrides reader and the refusal it shows",
  },
  "tests/client/features/credentials/lib/connection-account-model.test.ts": {
    "packages/client/src/features/credentials/lib/connection-account-model.ts":
      "signInVerdict: the feature-private verdict the Claude sign-in check shows; the case feeds it each backend and key source the SDK can report, which no door forwards",
  },
  "tests/client/features/credentials/lib/connection-fact-bounds.test.ts": {
    "packages/client/src/features/credentials/lib/connection-fact-model.ts":
      "boundRefusal, quirkFactRows, parseFactValue and withDeclaredOverride: the feature-private fact grammar whose refusals the case compares with the contract's declared schema",
    "packages/client/src/features/credentials/lib/connection-capability-fact-model.ts":
      "capabilityFactRows: the feature-private capability rows whose number facts the case compares with the contract's declared schema",
    "packages/client/src/features/credentials/lib/connection-route-scope.ts":
      "declaredFromRouteView: the feature-private write that puts the editor's route view back as the stored block the case parses",
  },
  "tests/client/features/credentials/lib/connection-pricing-tiers.test.ts": {
    "packages/client/src/features/credentials/lib/connection-fact-model.ts":
      "quirkFactRows, parseFactValue, withDeclaredOverride and withoutDeclaredOverride: the feature-private fact grammar whose price-step rows and patches the case builds and parses through the contract's declared schema",
    "packages/client/src/features/credentials/lib/connection-route-scope.ts":
      "declaredFromRouteView: the feature-private write that puts the editor's route view back as the stored block the case parses",
  },
  "tests/client/features/credentials/lib/native-ban-under-antislop.test.ts": {
    "packages/client/src/features/credentials/lib/connection-fact-model.ts":
      "quirkFactRows: the feature-private fact rows, whose native-ban row the case reads inactive under an antislop proxy; no door forwards them",
  },
  "tests/client/features/credentials/lib/connection-route-scope.test.ts": {
    "packages/client/src/features/credentials/lib/connection-route-scope.ts":
      "withRouteExtras, routeTransportPatch, withoutRouteEntry, staleRouteEntriesOf and routeChoicesOf: the feature-private route-scoped writes whose blocks the case parses through the contract's declared schema; no door forwards them",
  },
  "tests/client/features/credentials/lib/capability-rows-leaf-walk.test.ts": {
    "packages/client/src/features/credentials/lib/connection-capability-fact-model.ts":
      "CAPABILITY_ROWS: the feature-private row tables, which the case holds to the runtime walk of each block's schema so a table believable to tsc and wrong at runtime fails; no door forwards them",
  },
  "tests/client/features/credentials/components/connection-explain.ct.tsx": {
    "packages/client/src/features/credentials/lib/connection-explain-model.ts":
      "EXPLAIN_ROWS: the explain block's row ids, whose sources the case reads for every row the block draws; only the block renders them and no door forwards the tuple",
  },
  "tests/client/features/credentials/lib/connection-explain-model.test.ts": {
    "packages/client/src/features/credentials/lib/connection-explain-model.ts":
      "explainRows and countMechanismLine: the feature-private rows the explain block draws, whose source and guess note the case reads from a built explanation; no door forwards the model",
  },
  "tests/client/features/credentials/lib/connection-capability-fact-model.test.ts": {
    "packages/client/src/features/credentials/lib/connection-capability-fact-model.ts":
      "capabilityFactRows: the feature-private capability rows whose override source the case reads; it proves the line names the current fold rather than a prior reading (4527), and no door forwards the model",
    "packages/client/src/features/credentials/lib/connection-fact-model.ts":
      "FactRow: the row type the capability model returns, which the case narrows to read the source line and no door forwards",
  },
  "tests/client/features/user-admin/components/share-ip-certificate-failure.ct.tsx": {
    "packages/client/src/features/user-admin/lib/share-model.ts":
      "ipCertificateFailureGuidance: the per-code guidance the failed card shows, which only that card reads and no door forwards; the case asserts each code lands its own line",
  },
  "tests/client/data/bus/room-failed-notice.ct.tsx": {
    "packages/client/src/data/stream/room-failure-notice.ts":
      "roomFailureNotice: the words the room hook toasts per refusal code, which only the room registry reads and no door forwards",
  },
  "tests/client/lib/bug-report-bundle.dom.test.ts": {
    "packages/client/src/lib/bug-report-bundle.ts":
      "sliceMotionEvidence: the motion slices the dev bug-report capture builds, whose only caller is that capture and which no door forwards",
  },
  "tests/client/lib/display-styled.dom.test.ts": {
    "packages/client/src/lib/message-render.ts":
      "renderStyledMessageForDisplay: the display pass on the calling thread, the same per-script step the Worker runs; its browser door is useDisplayText, so the lib door forwards only its types",
  },
  "tests/client/features/buddy/_history-stories.tsx": {
    "packages/client/src/features/buddy/components/den-history.tsx":
      "DenHistory: the Changes view of a familiar's session, which only the Den's content pane renders and no door forwards",
  },
  "tests/client/features/character/components/_tag-row-stories.tsx": {
    "packages/client/src/features/character/components/character-tags-row.tsx":
      "CharacterTagsRow: the editor's tag row, which no door forwards and only the hero band renders",
  },
  "tests/client/features/discovery/surfaces/_duplicate-chats-stories.tsx": {
    "packages/client/src/features/discovery/components/corpus-duplicate-rows.tsx":
      "CorpusDuplicateChats: the Similarity tab's room-pair list, which only the tab renders and no door forwards; the case deletes a pair it does not read",
  },
  "tests/client/features/character/components/_context-band-stories.tsx": {
    "packages/client/src/features/character/components/character-context-band.tsx":
      "CharacterContextBand: the character section's context band, which only the section's context slot renders and no door forwards",
  },
  "tests/client/features/refinery/components/_setup-tab-stories.tsx": {
    "packages/client/src/features/refinery/components/refinery-context-tabs.tsx":
      "SetupTabBody: the refinery Setup tab, which only the section's tab body renders and no door forwards",
  },
  "tests/client/features/refinery/components/_versions-stories.tsx": {
    "packages/client/src/features/refinery/components/context-tabs.tsx":
      "VersionsTab: the refinery Versions tab, which only the section's tab body renders and no door forwards",
  },
  "tests/client/features/chat/components/_chat-reads-boundary-stories.tsx": {
    "packages/client/src/features/chat/components/variant-wire-viewer.tsx":
      "VariantWireViewer: the wire dialog, which only the message row opens behind a host-only trigger and no door forwards",
    "packages/client/src/features/chat/components/chat-list-character-filter.tsx":
      "ChatListFacesStrip: the chat list's faces strip, which only the list header renders and no door forwards",
  },
  "tests/client/features/chat/components/_talkativeness-name-stories.tsx": {
    "packages/client/src/features/chat/components/talkativeness-popover.tsx":
      "TalkativenessPopover: the chip and popover a Members row renders, which only the row's menu opens and no door forwards",
    "packages/client/src/features/chat/lib/member-rows.ts": "MemberCharacterRow: the seat view the popover takes, which no door forwards",
  },
  "tests/client/features/chat/components/_member-row-name-stories.tsx": {
    "packages/client/src/features/chat/components/member-row.tsx": "MemberRow: one Members row, which only the Members panel renders and no door forwards",
    "packages/client/src/features/chat/lib/member-rows.ts": "MemberCharacterRow and MemberPersonRow: the seat views the row takes, which no door forwards",
  },
  "tests/client/lib/platform-polyfills.test.ts": {
    "packages/client/src/lib/platform-polyfills.ts": "the polyfill entry main.tsx imports for its side effect; it exports nothing for a door to forward",
    "packages/client/src/lib/platform-shims.ts": "regExpEscape and isError: the shims the entry installs, compared with the builtins",
  },
  "tests/client/features/app-shell/lib/command-shortcut-label.test.ts": {
    "packages/client/src/features/app-shell/lib/command-shortcut-label.ts": "commandShortcutLabel: the feature-private platform key hint",
  },
  "tests/client/features/app-shell/components/appearance-accessibility-preferences.ct.tsx": {
    "packages/client/src/features/app-shell/lib/appearance-select-items.ts": "OS_PREFERENCE_ITEMS: the mode words the section's segments print",
  },
  "tests/client/features/config/lib/appearance-setting-place.dom.test.ts": {
    "packages/client/src/features/config/lib/appearance-setting-place.ts":
      "appearanceSettingPlace: the lookup the Looks note names and places each Appearance setting by, walked over every key a theme import can name",
  },
  "tests/client/features/app-shell/surfaces/app-shell-topbar.ct.tsx": {
    "packages/client/src/features/app-shell/lib/command-shortcut-label.ts":
      "commandShortcutLabel: the platform key hint the command chip's name and description spell",
    "packages/client/src/lib/chat-rename-names.ts":
      "renameChatButtonIdentity: the head of the rename button's name, which only this module's own builder uses in production and no door forwards",
  },
  "tests/client/features/notifications/_ct-stories.tsx": {
    "packages/client/src/routes/app-root.tsx":
      "AppRoot: the phone shell-attach case mounts the app root itself, because the room it proves is attached there and no door forwards a route",
  },
  "tests/client/routes/_route-pending-stories.tsx": {
    "packages/client/src/routes/route-pending.tsx": "RoutePending: the router's pending component, which only the router renders and no door forwards",
  },
  "tests/client/features/app-shell/surfaces/_shell-handover-stories.tsx": {
    "packages/client/src/routes/route-pending.tsx":
      "RoutePending: the mark a pending route paints in the shell's place, outside the shell's reduced-motion carrier",
  },
  "tests/client/features/chat/lib/empty-send-and-duration.test.ts": {
    "packages/client/src/features/chat/lib/continue-on-empty.ts": "resolveEmptySendAction: the feature-private empty-send dispatch",
    "packages/client/src/features/chat/lib/gen-duration.ts": "durationLabel and genDurationLabel: the feature-private duration formatting",
  },
  "tests/client/features/chat/components/appearance-row-subjects.ct.tsx": {
    "packages/client/src/lib/appearance-invariant-manifest.ts":
      "APPEARANCE_HISTORICAL_ROWS: the subject selectors the rated matrix judges on the transcript; the lib door forwards only the bridge contract production reads",
  },
  "tests/client/features/chat/components/chat-style-skins.ct.tsx": {
    "packages/client/src/lib/row-qualifiers.ts": "viewImageActionName: the portrait viewer opener accessible name",
    "packages/client/src/features/chat/lib/message-action-names.ts": "MESSAGE_EDIT_NAME: the row edit action and editor accessible name",
    "packages/client/src/features/chat/lib/message-row-variants.ts": "MESSAGE_ROW_SKINS: the skin rows each chat style's measured paint is held to",
  },
  "tests/client/features/chat/lib/composer-send-keys.test.ts": {
    "packages/client/src/features/chat/lib/composer-send-keys.ts":
      "shouldSendOnEnter: the feature-private Enter and chord dispatch the composer's keydown path reads",
  },
  "tests/client/features/stats/lib/analytics-view-model.dom.test.ts": {
    "packages/client/src/features/stats/lib/analytics-view-model.ts": "momentumBarItems: the feature-private bar labelling the Insights overview reads",
  },
  "tests/client/features/stats/lib/daily-chart-calendar.dom.test.ts": {
    "packages/client/src/features/stats/lib/local-calendar-folds.ts": "localTimeline: the feature-private calendar fold the Time tab's daily charts draw over",
    "packages/client/src/features/stats/lib/analytics-view-model.ts":
      "dailyTurnBuckets, dailyTokenBuckets and dailyCostBuckets: the feature-private daily chart buckets the Time tab draws",
  },
  "tests/client/features/chat/lib/move-neighbours.test.ts": {
    "packages/client/src/features/chat/lib/move-neighbours.ts": "moveNeighboursAt and moveReasons: the pure edge and generating gates the move arrows read",
  },
  "tests/client/features/buddy/_shell-stories.tsx": {
    "packages/client/src/routes/app-root.tsx":
      "AppRoot: the hatch prompt, the Den's rail state and the Den on the shell's panes mount at the app root, and no door forwards a route",
  },
  "tests/client/features/buddy/lib/den-model.dom.test.ts": {
    "packages/client/src/features/buddy/lib/den-model.ts":
      "denPose, denBondProgress and denStatScale: the pet's pose and the bond and stat meters the habitat reads",
  },
  "tests/client/features/buddy/lib/den-transcript.dom.test.ts": {
    "packages/client/src/features/buddy/lib/den-transcript.ts":
      "denTranscript and denActivityLabel: the feature-private transcript model the console draws, which no door forwards",
    "packages/client/src/features/buddy/lib/den-model.ts":
      "BuddyTranscriptEntry and DenEnding: the stored-session entry shape and the build's ending the transcript model folds",
  },
  "tests/client/features/buddy/lib/den-rooms.dom.test.ts": {
    "packages/client/src/features/buddy/lib/den-rooms.ts": "denRoomSlots, DEN_FIXED_SLOTS and denRoomFor: each room's slot plan and the room the Den picks",
  },
  "tests/client/features/rpg/lib/glyphs.dom.test.ts": {
    "packages/client/src/features/rpg/lib/glyphs.ts":
      "resolveItemIcon, resolveTrackerIcon, resolveConditionGlyph and ITEM_ICON_CHOICES: the feature-private glyph lookups whose own-key reads the suite drives directly, which no door forwards",
  },
  "tests/client/features/buddy/den-phone.ct.tsx": {
    "packages/client/src/features/buddy/lib/den-cocoon.ts": "COCOON_HUSK_FRAME and cocoonPlayMs: the husk frame the Den keeps and how long a hatch plays",
  },
  "tests/client/features/buddy/den-room.ct.tsx": {
    "packages/client/src/features/buddy/lib/den-rooms.ts": "DEN_STAGE and denRoomSlots: the stage the room's unit fits and the wall each room draws first",
  },
  "tests/client/features/buddy/den-care.ct.tsx": {
    "packages/client/src/features/buddy/lib/den-model.ts": "DEN_CARE_POSES and DEN_FOOD_ART: the poses each care plays and the art each served food stands as",
  },
  "tests/client/features/buddy/den-quirks.ct.tsx": {
    "packages/client/src/features/buddy/lib/den-model.ts":
      "DEN_QUIRKS, DEN_QUIRK_EVERY_MS and DEN_POSE_STEP_MS: each tier's quirks and the rest and step clocks the pet plays them on",
    "packages/client/src/features/buddy/lib/den-rooms.ts": "DEN_FIXED_SLOTS: the familiar's own place a wander leaves and returns to",
  },
  "tests/client/features/buddy/den-own-sheet-poses.ct.tsx": {
    "packages/client/src/features/buddy/lib/den-model.ts":
      "DEN_QUIRKS, DEN_QUIRK_EVERY_MS and DEN_POSE_STEP_MS: the sitting quirk a rest plays and the rest and step clocks the case advances",
  },
  "tests/client/features/chat/lib/display-row.test.ts": {
    "packages/client/src/features/chat/lib/display-row.ts": "displayDepthsOf and roomStandingOf: the depth and seat inputs every row's display call reads",
  },
  "tests/client/features/chat/lib/reply-parts.test.ts": {
    "packages/client/src/features/chat/lib/card-frame.ts":
      "CARD_FRAME_HTML_MAX_CHARS: the constant the case asserts, which no client door forwards because only its own module reads it",
    "packages/client/src/features/chat/lib/reply-parts.ts":
      "replyLayout and carriedRoomSheets: the feature-private split of a styled reply into frame runs and the room sheets it carries",
  },
  "tests/client/features/chat/lib/room-sheets.test.ts": {
    "packages/client/src/features/chat/lib/room-sheets.ts":
      "roomSheetSources and roomSheetsBefore: the feature-private choice of which rows' stylesheets a room carries",
  },
  "tests/client/features/chat/lib/panel-reads.test.ts": {
    "packages/client/src/features/chat/lib/reply-parts.ts": "readPanels and PANEL_READ_MAX_CHARS: the bounded panel read every drawn body takes",
  },
  "tests/client/features/chat/lib/split-paragraphs.test.ts": {
    "packages/client/src/features/chat/lib/split-paragraphs.ts": "splitIntoTrainParagraphs: the feature-private split of a reply into Tide's bubbles",
  },
  "tests/client/features/chat/components/styled-reply-frame.ct.tsx": {
    "packages/client/src/features/chat/lib/reply-parts.ts": "REPLY_CARRY_BUDGET_CHARS: the carry budget the over-budget reply is sized past",
  },
  "tests/ui/markdown/kit-reading-differential.dom.test.ts": {
    "packages/ui/src/markdown/math.ts": "MARKDOWN_MATH_PLUGIN: the math parse the renderer appends, which the differential's own parse must run",
    "packages/ui/src/markdown/policy.ts":
      "MARKDOWN_REMARK_PLUGINS: the renderer's remark plugins, which no door forwards, so the differential parses as the renderer does",
    "packages/ui/src/markdown/tail-hold.ts": "holdAmbiguousTail: the streamed transcript's tail hold, which the streamed axis runs before the repair",
  },
  "tests/ui/markdown/frame-lift.dom.test.ts": {
    "packages/ui/src/markdown/frame/frame-document-context.ts":
      "FrameDocumentContext: the frame-document flag FrameMarkdown requires, which only useFrameDocument sets inside a mounted effect, so a node render of the frame lift supplies it directly",
    "packages/ui/src/markdown/frame/raw-text-lift.ts":
      "liftRawText: the stand-in the lift picks, which no render shows when a reply names it only behind an escape",
  },
  "tests/client/features/chat/components/platform-pinned-band-height.suite.ct.tsx": {
    "packages/client/src/features/chat/lib/message-row-variants.ts": "MESSAGE_ROW_SKINS: the styles whose pinned band height the suite holds",
  },
  "tests/client/features/chat/components/platform-centred-column-width.suite.ct.tsx": {
    "packages/client/src/features/chat/lib/message-row-variants.ts": "MESSAGE_ROW_SKINS: the centred styles whose column width the suite holds",
  },
  "tests/client/features/chat/components/platform-art-fallback-initial.suite.ct.tsx": {
    "packages/client/src/features/chat/lib/message-row-variants.ts": "MESSAGE_ROW_SKINS: the art styles whose fallback initial the suite holds",
  },
  "tests/client/features/chat/components/platform-immersive-card-width.suite.ct.tsx": {
    "packages/client/src/features/chat/lib/message-row-variants.ts": "MESSAGE_ROW_SKINS: the immersive styles whose card width and fill the suite holds",
  },
  "tests/client/features/chat/components/platform-moonlit-card-shape.suite.ct.tsx": {
    "packages/client/src/features/chat/lib/message-row-variants.ts":
      "MESSAGE_ROW_SKINS: the styles that name their speaker and the skins that carry a header rule",
  },
  "tests/client/features/chat/components/message-avatar-reach.ct.tsx": {
    "packages/client/src/features/chat/lib/message-row-variants.ts": "MESSAGE_ROW_SKINS: the styles that paint an avatar, whose touch reach the suite holds",
  },
  "tests/client/features/chat/components/message-row-header-long-name.ct.tsx": {
    "packages/client/src/features/chat/lib/message-row-variants.ts": "MESSAGE_ROW_SKINS: the styles that seat the avatar chip in the message header",
  },
  "tests/client/features/chat/components/_context-divider-stories.tsx": {
    "packages/client/src/features/chat/components/message-row-divider.tsx":
      "renderContextBoundaryDivider: the divider label's own composition, which only the message row renders and no door forwards",
  },
  "tests/client/features/chat/lib/_chat-track-stories.tsx": {
    "packages/client/src/features/chat/lib/chat-track.tsx": "Track: the room's track carrier, which only the chat feature renders and no door forwards",
  },
  "tests/client/features/chat/components/_chat-header-title-stories.tsx": {
    "packages/client/src/features/chat/components/chat-header-title.tsx":
      "ChatHeaderTitle: the topbar's rename button, which only the chat header renders and no door forwards",
  },
  "tests/client/features/chat/components/_member-card-viewer-stories.tsx": {
    "packages/client/src/features/chat/components/member-card-viewer.tsx":
      "MemberCardViewer: the Members tab's card dialog, which only the committed-members tab renders and no door forwards",
  },
  "tests/client/features/chat/components/_add-member-popover-stories.tsx": {
    "packages/client/src/features/chat/components/add-member-popover.tsx":
      "AddMemberPopover: the Members tab's Add a character door, which only the roster tab renders and no door forwards",
  },
  "tests/client/features/word-lists/surfaces/_word-lists-stories.tsx": {
    "packages/client/src/features/word-lists/components/word-list-context-body.tsx":
      "WordListContextBody: a list's context pane, which only the shell's context panel renders and no door forwards",
  },
  "tests/client/features/rpg/components/_npc-card-stories.tsx": {
    "packages/client/src/features/rpg/components/tracker-blocks/npc-card-slots.tsx":
      "NpcCard: the present-character card, which only the scene panel's cast list renders and no door forwards",
  },
  "tests/client/features/character/components/_shelf-face-name-stories.tsx": {
    "packages/client/src/features/character/components/character-shelf.tsx":
      "CharacterShelf and ShelfFace: the landing's face buttons, which only the library landing renders and no door forwards",
  },
  "tests/client/features/chat/components/_flank-column-stories.tsx": {
    "packages/client/src/features/chat/components/room-flank.tsx":
      "FlankColumn: the room's plugin column and its sheet stamps, which only the room renders and no door forwards",
    "packages/client/src/features/chat/hooks/use-flank-presentation.ts": "FlankPresentation: the type of the presentation state the column renders",
  },
  "tests/client/features/preset/components/_macro-text-stories.tsx": {
    "packages/client/src/features/preset/components/macro-text.tsx":
      "MacroText: the preset surface's one template printer, which its two readouts import and no door forwards",
  },
  "tests/client/features/chat/components/chat-forks-and-duplicate.ct.tsx": {
    "packages/client/src/features/chat/lib/message-action-names.ts":
      "MESSAGE_ACTIONS_MENU_NAME and MESSAGE_DUPLICATE_NAME: the row menu trigger and the duplicate item the suite addresses",
  },
  "tests/client/features/chat/components/saved-replies-retry.ct.tsx": {
    "packages/client/src/features/chat/lib/message-action-names.ts": "MESSAGE_ACTIONS_MENU_NAME: the row menu trigger that opens the saved-replies door",
  },
  "tests/client/features/chat/components/_memory-view-stories.tsx": {
    "packages/client/src/features/chat/components/memory-view-tab.tsx":
      "MemoryViewTab: the Memory tab body, which only the chats section renders and no door forwards",
  },
  "tests/client/features/chat/components/_chat-forks-stories.tsx": {
    "packages/client/src/features/chat/components/settings-context-tab.tsx":
      "CommittedSettingsTab: the This-chat tab body, which only the chats section renders and no door forwards",
  },
  "tests/client/features/chat/components/message-reattribute-voice.ct.tsx": {
    "packages/client/src/features/chat/lib/message-action-names.ts": "the row menu trigger, both reattribute doors and the disabled reason the suite addresses",
  },
  "tests/client/features/chat/components/message-reasoning-and-move.ct.tsx": {
    "packages/client/src/features/chat/lib/message-action-names.ts": "the reasoning and move action names and refusal copy the suite addresses",
  },
  "tests/client/features/chat/components/platform-appearance-chat-style-picker.suite.ct.tsx": {
    "packages/client/src/features/chat/lib/message-row-variants.ts": "MESSAGE_ROW_SKINS: the production identity policy the picker diagram must represent",
  },
  "tests/client/features/chat/components/appearance-message-style-section.ct.tsx": {
    "packages/client/src/features/chat/lib/message-row-variants.ts": "MESSAGE_ROW_SKINS: the skin rows each chat style's diagram anatomy must represent",
    "packages/client/src/features/chat/lib/appearance-select-items.ts": "CHAT_STYLE_ITEMS: the label and gloss each picker cell prints",
    "packages/client/src/features/chat/lib/appearance-message-style-model.ts":
      "APPEARANCE_MESSAGE_STYLE_SUBCATEGORY: the section heading and the labels of its two switches",
  },
  "tests/client/features/workloads/components/platform-schedule-dialog-dismissal.suite.ct.tsx": {
    "packages/client/src/features/workloads/lib/workloads-schedule-model.ts":
      "SCHEDULE_CADENCE_LABELS: the production cadence names used to edit and reopen schedules",
  },
  "tests/client/features/workloads/hooks/use-library-import.dom.test.ts": {
    "packages/client/src/features/workloads/hooks/use-library-import.ts":
      "useLibraryImport: the feature-private folder-preview run, whose late-event and answer-ordering rules only its own callbacks can be driven through",
  },
  "tests/client/features/discovery/lib/corpus-duplicate-groups.test.ts": {
    "packages/client/src/features/discovery/lib/corpus-duplicate-groups.ts": "groupIdenticalArt: the feature-private duplicate grouping",
  },
  "tests/client/features/discovery/lib/corpus-readiness-passes.int.test.ts": {
    "packages/client/src/features/discovery/lib/corpus-readiness-passes.ts":
      "enqueueReadinessPass and isReadinessRun: the feature-private per-pass doors the suite sends through the production start verb",
    "packages/client/src/features/discovery/lib/corpus-analysis-state.ts": "CORPUS_READINESS_STAGE_IDS: the rail's rows, one door each",
  },
  "tests/client/features/discovery/components/corpus-readiness-rail.ct.tsx": {
    "packages/client/src/features/discovery/lib/corpus-readiness-passes.ts":
      "READINESS_PASSES: the prerequisite, door and confirm words each readiness row prints",
  },
  "tests/client/features/discovery/lib/corpus-vocabulary.test.ts": {
    "packages/client/src/features/discovery/lib/corpus-vocabulary.ts": "distilledCensus: the feature-private census phrasing both Corpus bands print",
  },
  "tests/client/features/preset/lib/template-addresses.test.ts": {
    "packages/client/src/features/preset/lib/template-rows.ts": "templateGroups, templateRowById and templateStoredText: the feature-private template model",
  },
  "tests/client/features/preset/lib/template-splice-tokens.dom.test.ts": {
    "packages/client/src/features/preset/lib/template-rows.ts":
      "templateFieldSuggestions: the feature-private list a template's field, its flagged lines and the readout beside it all read",
  },
  "tests/client/features/preset/components/template-drill-in-kind.ct.tsx": {
    "packages/client/src/features/preset/lib/template-rows.ts": "TEMPLATE_KIND_LABEL: the display word a template's kind chip and its list kicker print",
  },
  "tests/client/features/preset/components/sampler-order-grip-pairing.ct.tsx": {
    "packages/client/src/features/preset/lib/preset-control-copy.ts": "knobLabel: the sampler order list's accessible name",
  },
  "tests/client/features/config/lib/theme-css-warnings.test.ts": {
    "packages/client/src/features/config/lib/theme-css-warnings.ts":
      "themeCssHookWarnings: the feature-private stale-hook check over a planted surface and rename table",
    "packages/client/src/owner-css/renames.ts": "OWNER_CSS_RENAMES: the production rows the retired-attribute warning reads",
  },
  "tests/client/owner-css/rewrite.test.ts": {
    "packages/client/src/owner-css/rewrite.ts": "rewriteRenamedHooks: the rename rewrite over a planted table and the production one",
    "packages/client/src/owner-css/renames.ts": "OWNER_CSS_RENAMES: the production rows the retired-property rewrite reads",
  },
  "tests/client/owner-css-surface.repo.int.test.ts": {
    "packages/client/src/lib/appearance-carrier-manifest.ts": "APPEARANCE_CHANNEL_ROWS: the channel roster the generated surface must cover",
    "packages/client/src/owner-css/renames.ts": "OWNER_CSS_RENAMES: the production table the surface test reconciles against the generated surface",
  },
  "tests/client/lib/appearance-carrier-manifest.test.ts": {
    "packages/client/src/lib/appearance-carrier-manifest.ts":
      "the carrier manifest tables the suite reconciles; the lib door forwards only the owner keys production reads",
  },
  "tests/workbench/check-command.int.test.ts": {
    "packages/workbench/src/check-command.ts":
      "compileWork: the checker compile under a scripted sandbox, the only door to its grant, framing, verdict, heap and death guards",
    "packages/workbench/src/sandbox.ts": "Sandbox: the typed child facade a scripted launch implements",
    "packages/workbench/src/sandbox-grants.ts": "SandboxKind and SandboxGrantError: the launch kind, and the refusal a broken install's grants throw",
  },
  "tests/workbench/check-verdict.test.ts": {
    "packages/workbench/src/check-protocol.ts": "CheckVerdict: the wire shape the checker's verdict is parsed into",
    "packages/workbench/src/check-verdict.ts": "outcomeOf: the verdict-to-outcome rule, which this unit suite drives directly",
  },
  "tests/workbench/child-channel.int.test.ts": {
    "packages/workbench/src/sandbox.ts":
      "spawnSandbox: starts the real bash child with a hostile observer preloaded, the only way to speak for a script that escaped",
    "packages/workbench/src/sandbox-grants.ts": "buildLaunch and HOST_LAYOUT: the production flags that observer's child starts under",
  },
  "tests/workbench/escape-corpus-frames.int.test.ts": {
    "packages/workbench/src/sandbox.ts":
      "spawnSandbox: starts the real bash child with a hostile observer preloaded, the only way to send the frames a script that escaped would send",
    "packages/workbench/src/sandbox-grants.ts": "buildLaunch and HOST_LAYOUT: the production flags that observer's child starts under",
  },
  "tests/workbench/escape-corpus-node.int.test.ts": {
    "packages/workbench/src/sandbox-grants.ts":
      "buildLaunch and HOST_LAYOUT: the production flags the escaped-script observer preloaded into the real bash child runs under, which no door hands out",
  },
  "tests/workbench/inspector-signal.int.test.ts": {
    "packages/workbench/src/sandbox-grants.ts":
      "buildLaunch and HOST_LAYOUT: the production flags each child's stand-in starts under for the debug-signal sends, which no door hands out",
  },
  "tests/workbench/sandbox-grants.test.ts": {
    "packages/workbench/src/sandbox-grants.ts":
      "buildLaunch: the read grants a child process starts with, built over a Windows and a release-image layout no test host has; the door forwards only runWorkbench",
  },
  "tests/workbench/sandbox-permission.int.test.ts": {
    "packages/workbench/src/sandbox-grants.ts":
      "buildLaunch and HOST_LAYOUT: the production flags a probe preloaded into each real child entry runs under, which no door hands out",
  },
  "tests/client/features/chat/components/platform-prose-action-groups.suite.ct.tsx": {
    "packages/client/src/features/chat/lib/prose.ts":
      "USER_PROSE_SLOT_IDS: the constant the case asserts, which no client door forwards because only its own module reads it",
  },
  "tests/client/features/chat/components/prose-reset-confirm.ct.tsx": {
    "packages/client/src/features/chat/lib/prose.ts":
      "USER_PROSE_SLOT_IDS: the constant the case asserts, which no client door forwards because only its own module reads it",
  },
  "tests/client/features/chat/components/reply-failure-notice.ct.tsx": {
    "packages/client/src/features/chat/lib/bus.ts":
      "CONNECTION_FIXABLE_FAILURE_REASONS: the constant the case asserts, which no client door forwards because only its own module reads it",
  },
  "tests/client/features/plugin/components/platform-plugin-presentation.suite.ct.tsx": {
    "packages/client/src/features/plugin/lib/ui.ts":
      "resolvePluginBoundTiles: the function the case asserts, which no client door forwards because only its own module reads it",
  },
  "tests/client/features/plugin/components/plugin-frame-refusal.ct.tsx": {
    "packages/client/src/features/plugin/lib/frame.ts":
      "PLUGIN_FRAME_CALL_REFUSED and pluginFrameResultMessage: the constants and functions the case asserts, which no client door forwards because only its own module reads them",
  },
  "tests/client/features/plugin/lib/ui-visibility.contract.test.ts": {
    "packages/client/src/features/plugin/lib/ui.ts":
      "resolvePluginNodeShown and resolvePluginPrimaryButton: the functions the case asserts, which no client door forwards because only its own module reads them",
  },
  "tests/client/features/refinery/components/schema-plan-failure.ct.tsx": {
    "packages/client/src/features/refinery/lib/schema-plan.ts":
      "REFINERY_SCHEMA_PLAN_UNCHECKED_LINE: the constant the case asserts, which no client door forwards because only its own module reads it",
  },
  "tests/client/features/roster-preset/components/roster-stamp-line.ct.tsx": {
    "packages/client/src/features/roster-preset/lib/presets.ts":
      "rulePresetKnobBagToInputs: the function the case asserts, which no client door forwards because only its own module reads it",
  },
  "tests/client/features/roster-preset/surfaces/platform-member-save.suite.ct.tsx": {
    "packages/client/src/features/roster-preset/lib/presets.ts":
      "rulePresetKnobBagToInputs: the function the case asserts, which no client door forwards because only its own module reads it",
  },
  "tests/client/features/credentials/components/embed-window-notice.ct.tsx": {
    "packages/client/src/lib/embedding.ts":
      "SMALL_EMBED_WINDOW_TOKENS: the constant the case asserts, which no client door forwards because only its own module reads it",
  },
  "tests/client/features/preset/lib/limit-sources.contract.test.ts": {
    "packages/client/src/features/preset/lib/reads.ts":
      "windowFloorRaises: the function the case asserts, which no client door forwards because only its own module reads it",
  },
  "tests/client/features/preset/lib/role-handling-and-requirements.test.ts": {
    "packages/client/src/features/preset/lib/reads.ts":
      "userRoleHandlingOptions: the function the case asserts, which no client door forwards because only its own module reads it",
  },
  "tests/client/lib/embed-window-notice.dom.test.ts": {
    "packages/client/src/lib/embedding.ts":
      "SMALL_EMBED_WINDOW_TOKENS: the constant the case asserts, which no client door forwards because only its own module reads it",
  },
} as const satisfies Readonly<Record<string, Readonly<Record<string, string>>>>;

interface MirrorRule {
  readonly name: string;
  readonly comment: string;
  readonly from: string;
  readonly fromNot?: string;
  readonly to: string;
  readonly toNot: readonly string[];
  readonly runtime: boolean;
}

function mirrorRule({ name, comment, from, fromNot, to, toNot, runtime }: MirrorRule, exempt: readonly string[] = []): IForbiddenRuleType {
  return {
    name,
    comment,
    severity: "error",
    from: { path: from, pathNot: [...(fromNot === undefined ? [] : [fromNot]), ...exempt] },
    to: { path: to, pathNot: [...toNot], ...(runtime ? { dependencyTypesNot: RUNTIME_ONLY } : {}) },
  };
}

// The rule for every suite of the tree but the listed ones, then one copy per listed suite with its named files
// admitted. Each copy needs its own name: `extends` merges forbidden rules by name, so a second rule of one name
// replaces the first.
function withListedCopies(pkg: string, rule: MirrorRule): IForbiddenRuleType[] {
  const listed = Object.entries(PACKAGE_TEST_REACHES).filter(([path]) => path.startsWith(`tests/${pkg}/`));
  return [
    mirrorRule(
      rule,
      listed.map(([path]) => `^${RegExp.escape(path)}$`),
    ),
    ...listed.map(([path, files]) =>
      mirrorRule({
        name: `${rule.name}-listed-${withoutExtension(path.replace(/^tests\/[^/]+\//u, "")).replaceAll("/", "-")}`,
        comment: rule.comment,
        from: `^${RegExp.escape(path)}$`,
        to: rule.to,
        toNot: [...rule.toNot, ...Object.keys(files).map((file) => `^${RegExp.escape(file)}$`)],
        runtime: rule.runtime,
      }),
    ),
  ];
}

function packageTestMirrorRules([pkg, packageCake]: readonly [string, string]): IForbiddenRuleType[] {
  const tree = `^tests/${pkg}/`;
  // The credential firewall (providers-public-surface-only) already holds every inference internal behind its door.
  const typeContracts = pkg !== "inference";
  return [
    ...withListedCopies(pkg, {
      name: `tests-${pkg}-mirror-cake`,
      comment: `A ${pkg} suite runs production only from the packages ${pkg} may import; other production reaches it through a testkit door.`,
      from: tree,
      to: SOURCE,
      toNot: [packageCake],
      runtime: true,
    }),
    ...withListedCopies(pkg, {
      name: `tests-${pkg}-front-doors-only`,
      comment: `A ${pkg} suite enters every package through a subpath its exports map declares.`,
      from: tree,
      ...(typeContracts ? { fromNot: TEST_TYPE_CONTRACT } : {}),
      to: SOURCE,
      toNot: [...PACKAGE_DOORS, ...TEST_CONSTANT_HOME_PATHS],
      runtime: false,
    }),
    ...(typeContracts && pkg !== "client"
      ? [
          mirrorRule({
            name: `tests-${pkg}-type-contracts-own-internals`,
            comment: `A ${pkg} type contract may name its own package's internal types; every other package enters through its door.`,
            from: `${tree}.*${TEST_TYPE_CONTRACT}`,
            to: SOURCE,
            toNot: [...PACKAGE_DOORS, `^packages/${pkg}/src/`],
            runtime: false,
          }),
        ]
      : []),
    ...(pkg === "client"
      ? [
          mirrorRule({
            name: "tests-client-mirror-own-feature",
            comment: "A feature suite or story runs only its own feature's door; another feature reaches it through the composed registries.",
            from: "^tests/client/features/([^/]+)/",
            to: `${CLIENT}features/`,
            toNot: [`${CLIENT}features/$1/`, ...TEST_CONSTANT_HOME_PATHS],
            runtime: true,
          }),
          mirrorRule({
            name: "tests-client-mirror-own-tier",
            comment: "A suite of a client tier below the features runs no feature door.",
            from: "^tests/client/(?!features/)[^/]+/",
            to: `${CLIENT}features/`,
            toNot: TEST_CONSTANT_HOME_PATHS,
            runtime: true,
          }),
          mirrorRule({
            name: "tests-client-tiers-no-feature-tests",
            comment:
              "A suite of a client tier below the features imports no feature's test files; a helper two worlds share goes through a tests/support door.",
            from: "^tests/client/(?!features/)[^/]+/",
            to: "^tests/client/features/",
            toNot: [],
            runtime: false,
          }),
          mirrorRule({
            name: "tests-client-features-own-test-helpers",
            comment: "A feature suite imports only its own feature's test files; a helper two features share goes through a tests/support door.",
            from: "^tests/client/features/([^/]+)/",
            to: "^tests/client/features/",
            toNot: ["^tests/client/features/$1/"],
            runtime: false,
          }),
          mirrorRule({
            name: "tests-client-type-contracts-own-internals",
            comment: "A type contract under a feature or tier directory may name that directory's internal types; every other module enters through its door.",
            from: `^tests/client/(features/[^/]+|(?!features/)[^/]+)/.*${TEST_TYPE_CONTRACT}`,
            to: SOURCE,
            toNot: [...PACKAGE_DOORS, `${CLIENT}$1/`],
            runtime: false,
          }),
          mirrorRule({
            name: "tests-client-type-contracts-tier-doors",
            comment: "A type contract directly under tests/client/ or tests/client/features/ names only door types.",
            from: `^tests/client/(?:features/)?[^/]+${TEST_TYPE_CONTRACT}`,
            to: SOURCE,
            toNot: PACKAGE_DOORS,
            runtime: false,
          }),
        ]
      : []),
  ];
}

const TEST_WORLDS = [
  {
    name: "testkit-corpus-admission-owner",
    comment: "Raw corpus hydration is private to the ISO parser and Node fixture owner, not a suite-facing trust factory.",
    severity: "error",
    from: { pathNot: ["^tests/support/iso/corpus\\.ts$", "^tests/support/node/corpus\\.ts$"] },
    to: { path: "^tests/support/iso/corpus-admission\\.ts$", dependencyTypesNot: ["type-only", "type-import"] },
  },
  {
    name: "client-persisted-store-implementation",
    comment: "Persistence names enter through the typed factory (D321).",
    severity: "error",
    from: { pathNot: "^packages/client/src/state/create-persisted-store\\.ts$" },
    to: { path: "^packages/client/src/state/persisted-store-implementation\\.ts$" },
  },
  {
    name: "client-persisted-draft-implementation",
    comment: "Draft names enter through the typed factory (D321).",
    severity: "error",
    from: { pathNot: "^packages/client/src/state/create-entity-draft-store\\.ts$" },
    to: { path: "^packages/client/src/state/entity-draft-store-implementation\\.ts$" },
  },
  {
    name: "browser-tests-no-server-runtime",
    severity: "error",
    from: { path: BROWSER_TEST_PATHS, pathNot: BROWSER_TEST_FILES },
    to: { path: "^packages/server/", dependencyTypesNot: ["type-only"] },
  },
  {
    name: "node-tests-no-browser-helpers",
    comment:
      "This Node-rooted helper imports browser declarations. Keep root/server preparation here; move DOM/evaluate helpers to the existing browser/spec owner and call both from the CT spec. A Node test that reaches browser declarations through a testkit or listed test-side file is reported on that file by node-test-side-no-browser-helpers, not on the test.",
    severity: "error",
    from: { path: NODE_TEST_PATHS },
    to: { path: [TEST_BROWSER_SUPPORT, ...BROWSER_MOUNT_PATHS] },
  },
  {
    name: "node-test-side-no-browser-helpers",
    comment:
      "The reach half of node-tests-no-browser-helpers: the iso testkit world and the listed test-side files a Node test may import cannot reach browser declarations through any chain. The violation is reported on the file that starts the chain, not on the test that imports it.",
    severity: "error",
    from: { path: [TEST_ISO_WORLD, ...NODE_TEST_SIDE_PATHS] },
    to: { path: [TEST_BROWSER_SUPPORT, ...BROWSER_MOUNT_PATHS], reachable: true },
  },
  {
    name: "node-tests-closed-test-side-imports",
    comment:
      "The split of node-tests-no-browser-helpers reads each Node-world file's own imports only, so a Node-world file imports test-side and root files from the Node program, the iso testkit world, the browser rules' own targets, NODE_TEST_SIDE_FILES and ROOT_FILES_TESTS_LOAD alone. List a new file there with its reason, or reach it through a testkit door.",
    severity: "error",
    from: { path: NODE_TEST_PATHS },
    to: {
      path: [TEST_SIDE_TREES, ROOT_FILE],
      pathNot: [NODE_TEST_PATHS, TEST_ISO_WORLD, TEST_BROWSER_SUPPORT, ...BROWSER_MOUNT_PATHS, ...NODE_TEST_SIDE_PATHS, ...ROOT_FILE_PATHS],
      dependencyTypesNot: ["core"],
    },
  },
  {
    name: "browser-mounts-no-node-or-server",
    comment:
      "Type edges and wrappers also bring compiler dependencies into the browser program. A mount that reaches Node or server code through a listed browser-support or helper file is reported on that file by browser-mount-entries-no-node-or-server, not on the mount.",
    severity: "error",
    from: { path: BROWSER_MOUNT_PATHS, pathNot: BROWSER_TEST_FILES },
    to: { path: ["^tests/support/node/", NODE_BUILTINS, SRV] },
  },
  {
    name: "browser-mount-entries-no-node-or-server",
    comment:
      "The reach half of browser-mounts-no-node-or-server: the iso testkit world, the browser-support files and helpers a mount may import, and the browser packages' own root files cannot reach Node or server code through any chain. The violation is reported on the file that starts the chain, not on the mount that imports it.",
    severity: "error",
    from: { path: [TEST_ISO_WORLD, ...MOUNT_ENTRY_PATHS, ...Object.keys(BROWSER_PACKAGE_ROOT_FILES)] },
    to: { path: ["^tests/support/node/", NODE_BUILTINS, SRV], reachable: true },
  },
  {
    name: "browser-mounts-closed-imports",
    comment:
      "The split of browser-mounts-no-node-or-server reads each mount's own imports only, so a mount imports the iso testkit world, the source of the browser packages (client, ui, kit, contracts), MOUNT_SUPPORT_FILES and MOUNT_HELPER_FILES alone. List a new file there with its reason; Node and server targets stay with the rule above.",
    severity: "error",
    from: { path: BROWSER_MOUNT_PATHS, pathNot: BROWSER_TEST_FILES },
    to: {
      path: [TEST_SIDE_TREES, ROOT_FILE, "^packages/", "^tooling/"],
      pathNot: [TEST_ISO_WORLD, "^tests/support/node/", SRV, BROWSER_PACKAGE_SRC, ...MOUNT_ENTRY_PATHS],
      dependencyTypesNot: ["core"],
    },
  },
  {
    name: "browser-packages-src-closed",
    comment:
      "A mount's reach into the browser packages is judged by their direct rules (the cake, node-builtin and server rules), which hold only while their source imports no other file of its package than BROWSER_PACKAGE_ROOT_FILES.",
    severity: "error",
    from: { path: BROWSER_PACKAGE_SRC },
    to: { path: "^packages/(?:client|ui|kit|contracts)/(?!src/)", pathNot: Object.keys(BROWSER_PACKAGE_ROOT_FILES) },
  },
  {
    name: "test-helper-world-direction",
    comment:
      "A testkit file imports only its own world or a lower one. The reach is judged by browser-mount-entries-no-node-or-server (iso to Node support), node-test-side-no-browser-helpers (iso to browser support) and node-tests-no-browser-helpers (Node support is a Node-world file), so a chain is reported on the file that starts it.",
    severity: "error",
    from: { path: "^tests/support/(iso|node)/" },
    to: { path: "^tests/support/(node|browser)/", pathNot: "^tests/support/$1/" },
  },
  {
    name: "testkit-app-router-bridge",
    comment: "The server root exports only AppRouter; test helpers cannot execute the type bridge.",
    severity: "error",
    from: { path: "^tests/support/" },
    to: { path: SERVER_ROOT, dependencyTypesNot: ["type-only"] },
  },
  {
    name: "testkit-tooling-doors",
    severity: "error",
    from: { path: "^tests/support/" },
    to: { path: "^tooling/src/", pathNot: ["^tooling/src/[^/]+/index\\.ts$", "^tooling/src/floor/"] },
  },
  {
    name: "testkit-doors-only",
    comment: "Tests reach @orb/testkit through the doors its package.json exports; a deep path is a private helper.",
    severity: "error",
    from: { path: "^(tests|scripts|playwright)/", pathNot: "^tests/support/" },
    to: {
      path: "^tests/support/",
      pathNot: [
        "^tests/support/(iso|browser)/index\\.ts$",
        "^tests/support/browser/spec\\.ts$",
        "^tests/support/node/(index|auth|helpers|composed|ct|ct-corpus|tool-fixtures|composed-real)\\.ts$",
        "^tests/support/node/arbitraries/index\\.ts$",
        "^tests/support/node/sdk-process-control\\.ts$",
        "^tests/support/node/factories/rows\\.ts$",
      ],
    },
  },
  {
    name: "playwright-runner-no-env-loader",
    comment:
      "The server env module loads the operator `.env` into the process that imports it, and the composed door loads that module. A runner-side file that reaches either puts the operator's secrets into the runner, its workers and every webServer started after it. Import Node helpers through @orb/testkit/node/helpers. This rule reads each file's own imports: a reachable rule would follow the helpers door's lazy imports of the server graph, so tests/e2e/support/runner-env.int.test.ts holds the transitive reach by collecting every spec under a canary `.env`.",
    severity: "error",
    from: { path: PLAYWRIGHT_RUNNER_FILES, pathNot: E2E_VITEST_SUITES },
    to: { path: ["^tests/support/node/composed\\.ts$", `${SRV}foundation/env/index\\.ts$`], dependencyTypesNot: ["type-only", "type-import"] },
  },
  {
    name: "e2e-no-client-lib-barrel",
    comment:
      "The node-side e2e transform loads the whole @orb/client/lib barrel, including its .tsx re-exports, so a spec or helper imports each name from its own module (#client/lib/<module>.ts) instead (.claude/rules/browser-tests.md).",
    severity: "error",
    from: { path: "^tests/e2e/" },
    to: { path: "^packages/client/src/lib/index\\.ts$" },
  },
  {
    name: "testkit-no-env-loader",
    comment:
      "The server env module loads the operator `.env` into every process that imports it, and the process seams import it, so testkit reaches the parsed record (foundation/env/record) instead. The two children exist to load that module in a process of their own. This rule reads each file's own imports: a reachable rule would follow the lazy loaders in the tooling doors, so tests/e2e/support/runner-env.int.test.ts holds the transitive reach by collecting both runners under a canary `.env`.",
    severity: "error",
    from: { path: "^tests/support/", pathNot: TESTKIT_ENV_LOADER_CHILDREN },
    to: { path: [`${SRV}foundation/env/index\\.ts$`, `${SRV}entry/compose/process-seams\\.ts$`], dependencyTypesNot: ["type-only", "type-import"] },
  },
  {
    name: "testkit-rows-persistence-only",
    comment: "Only persistence-tier tests insert rows directly; every other test seeds through the composed root's verbs.",
    severity: "error",
    from: { path: "^(tests|scripts|playwright)/", pathNot: ["^tests/support/", "^tests/db/", "^tests/.*/persistence/"] },
    to: { path: ROWS_TIER },
  },
  {
    name: "testkit-rows-closed-importers",
    comment: "Inside testkit only the closed list may import a row reader, so a door seed cannot hand a row to a verb suite.",
    severity: "error",
    from: { path: "^tests/support/", pathNot: ROWS_IMPORTERS },
    to: { path: ROWS_TIER },
  },
  {
    name: "testkit-persistence-helpers-own-tier",
    comment:
      "A helper under a persistence directory serves only its own tier; a historic state other suites need has one sanctioned home in testkit's factories.",
    severity: "error",
    from: { path: "^(tests|scripts|playwright)/", pathNot: ["^tests/support/", "^tests/db/", "^tests/.*/persistence/"] },
    to: { path: "^tests/.*/persistence/" },
  },
  ...serverTestMirrorRules(),
  ...Object.entries(CAKE).flatMap(packageTestMirrorRules),
] satisfies IForbiddenRuleType[];

const CLIENT_BOUNDARIES = [
  {
    name: "client-data-no-folder-cycle",
    comment: "The data layer's folders form a chain; a folder cycle names no owner for the shared half.",
    severity: "error",
    scope: "folder",
    from: { path: "^packages/client/src/data/" },
    to: { circular: true },
  },
  {
    name: "client-data-root-below-bus",
    comment:
      "The bus reads the tRPC client and the invalidation seam, so the data root files sit below it; only the door re-exports the bus. A folder rule cannot see a parent folder and its child.",
    severity: "error",
    from: { path: "^packages/client/src/data/[^/]+$", pathNot: "^packages/client/src/data/index\\.ts$" },
    to: { path: "^packages/client/src/data/bus/" },
  },
  {
    name: "client-data-stream-floor",
    comment: "The stream transport (the socket event source and the room registry) is the data layer's floor.",
    severity: "error",
    from: { path: "^packages/client/src/data/stream/" },
    to: { path: "^packages/client/src/data/(?!stream/)" },
  },
  {
    name: "browser-and-iso-no-node-builtins",
    severity: "error",
    from: { path: [KIT, CONTRACTS, CLIENT, UI, "^tests/support/iso/"] },
    to: { dependencyTypes: ["core"] },
  },
  {
    name: "bus-contract-no-credentials",
    severity: "error",
    from: { path: `${CONTRACTS}(chat|user-bus|notifications|events|world-info|rpg|automation|workloads)/` },
    to: { path: `${CONTRACTS}credentials/` },
  },
  {
    name: "client-no-backend-runtime",
    severity: "error",
    from: { path: "^packages/client/" },
    to: { path: ["^packages/server/", DB], dependencyTypesNot: ["type-only"] },
  },
  {
    name: "client-backend-types-only-through-trpc",
    comment: "data/trpc.ts owns the intentional server compiler dependency.",
    severity: "error",
    from: { path: "^packages/client/", pathNot: CLIENT_TRPC },
    to: { path: ["^packages/server/", DB], dependencyTypes: ["type-only"] },
  },
  {
    name: "client-trpc-type-target",
    comment: "The server root constrains the imported name; this rule constrains resolved paths and edge kinds.",
    severity: "error",
    from: { path: CLIENT_TRPC },
    to: { path: ["^packages/server/", DB], pathNot: SERVER_ROOT, dependencyTypes: ["type-only"] },
  },
  {
    name: "client-feature-front-door",
    comment: "Only styles/index.ts receives the shell stylesheet exception required by client-architecture-lockdown \u00A74.5.",
    severity: "error",
    from: { path: CLIENT, pathNot: [`${CLIENT}features/`, CLIENT_CSS_ENTRY] },
    to: {
      path: `${CLIENT}features/[^/]+/.+`,
      pathNot: `${CLIENT}features/[^/]+/index\\.ts$`,
    },
  },
  {
    name: "client-css-front-door-shell-only",
    comment: "Together with client-feature-front-door, only styles/index.ts can import the shell stylesheet.",
    severity: "error",
    from: { path: `${CLIENT}styles/` },
    to: {
      path: `${CLIENT}features/[^/]+/.+`,
      pathNot: CLIENT_SHELL_CSS,
      dependencyTypes: ["import"],
    },
  },
  {
    name: "client-features-no-cross",
    comment: "Cross-feature operations are injected; type-only composition shapes remain legal.",
    severity: "error",
    from: { path: `${CLIENT}features/([^/]+)/` },
    to: {
      path: `${CLIENT}features/([^/]+)/`,
      pathNot: `${CLIENT}features/$1/`,
      dependencyTypesNot: ["type-only"],
    },
  },
  {
    name: "confirm-uses-composite",
    severity: "error",
    from: { path: `${CLIENT}features/` },
    to: { path: "^packages/ui/src/primitives/alert-dialog/" },
  },
  {
    name: "client-tanstack-form-only-in-forms-editor",
    comment: "One createFormHook instance owns TanStack Form; every other form goes through the editor factories.",
    severity: "error",
    from: { path: CLIENT, pathNot: `${CLIENT}forms/editor/` },
    to: { path: "node_modules/@tanstack/(react-form|form-core)/" },
  },
  {
    name: "client-forms-editor-front-door",
    comment: "useAppForm and the bound fields stay behind forms/editor/index.ts, which exports the factories only.",
    severity: "error",
    from: { path: CLIENT, pathNot: `${CLIENT}forms/editor/` },
    to: { path: `${CLIENT}forms/editor/`, pathNot: `${CLIENT}forms/editor/index\\.ts$` },
  },
  {
    name: "view-transition-fence",
    severity: "error",
    from: {
      path: CLIENT,
      pathNot: [`${CLIENT}lib/index\\.ts$`, `${CLIENT}state/shell-store\\.ts$`],
    },
    to: { path: `${CLIENT}lib/view-transition\\.ts$` },
  },
  {
    name: "ui-class-merge-seal",
    comment: "A merger without the governed token groups silently drops custom-token classes.",
    severity: "error",
    from: {
      path: UI,
      pathNot: `${UI}lib/class-merge\\.ts$`,
    },
    to: { path: "node_modules/tailwind-merge/" },
  },
  {
    name: "ui-tailwind-variants-runtime-seal",
    comment: "The configured factory disables internal merging so the governed final merge runs exactly once.",
    severity: "error",
    from: {
      path: UI,
      pathNot: `${UI}lib/class-merge\\.ts$`,
    },
    to: {
      path: "node_modules/tailwind-variants/",
      dependencyTypesNot: ["type-only"],
    },
  },
  {
    name: "search-minisearch-seal",
    comment: "The lexical engine has one owner; vector verbs query the database instead.",
    severity: "error",
    from: {
      path: "^packages/server/",
      pathNot: "^packages/server/src/domain/search/substrate/field-index\\.ts$",
    },
    to: { path: "node_modules/minisearch/" },
  },
  {
    name: "client-nothing-imports-main",
    comment: "Only the page's entry script (entry.ts, which loads main.tsx after the polyfills) imports the composition root.",
    severity: "error",
    from: { path: CLIENT, pathNot: `${CLIENT}(main\\.tsx|entry\\.ts)$` },
    to: { path: `${CLIENT}main\\.tsx$` },
  },
  {
    name: "client-composition-tier-door-only",
    comment: "A composition helper must not launder cross-feature runtime access into a lower tier.",
    severity: "error",
    from: { path: CLIENT, pathNot: [`${CLIENT}main\\.tsx$`, `${CLIENT}dev/`] },
    to: { path: `${CLIENT}dev/` },
  },
  {
    name: "client-compose-door-only",
    comment: "Browser test support mounts the production composition door; Node and isomorphic helpers do not.",
    severity: "error",
    from: { pathNot: [`${CLIENT}main\\.tsx$`, `${CLIENT}routes/router\\.tsx$`, `${CLIENT}compose/`, TEST_BROWSER_SUPPORT, TEST_TREES] },
    to: { path: `${CLIENT}compose/` },
  },
  {
    name: "tests-client-compose-door-only",
    comment: "A test reaches the composition door through browser test support, or reads a listed registry file for its definitions.",
    severity: "error",
    from: { path: TEST_TREES, pathNot: TEST_BROWSER_SUPPORT },
    to: { path: `${CLIENT}compose/`, pathNot: TEST_CONSTANT_HOME_PATHS },
  },
  {
    name: "plugin-ui-guest-worker-no-react",
    comment: "React refresh reads window at load; the guest Worker cannot reach React modules through any chain.",
    severity: "error",
    from: { path: `${CLIENT}features/plugin/lib/ui-guest/ui-guest\\.worker\\.ts$` },
    to: { path: [`${CLIENT}lib/index\\.ts$`, "\\.tsx$"], reachable: true },
  },
  {
    name: "display-pass-worker-no-react",
    comment: "React refresh reads window at load; the display-pass Worker cannot reach React modules through any chain.",
    severity: "error",
    from: { path: `${CLIENT}lib/display-pass\\.worker\\.ts$` },
    to: { path: [`${CLIENT}lib/index\\.ts$`, "\\.tsx$"], reachable: true },
  },
  {
    name: "display-scripts-off-main-thread",
    comment:
      "message-render.ts, display-styled.ts and regex-instrumented.ts run regex scripts on the calling thread; a browser surface reads the display pipeline through useDisplayText and the editor's preview through runRegexPreview, which run them in the display-pass Worker.",
    severity: "error",
    from: { path: CLIENT, pathNot: [`${CLIENT}lib/`, `${CLIENT}features/chat/hooks/use-display-text\\.ts$`] },
    to: {
      path: [`${CLIENT}lib/message-render\\.ts$`, `${CLIENT}lib/display-styled\\.ts$`, `${CLIENT}lib/regex-instrumented\\.ts$`],
      dependencyTypesNot: ["type-only"],
    },
  },
] satisfies IForbiddenRuleType[];

const SERVER_AUTHORITY = [
  {
    name: "process-env-composition-root-only",
    comment:
      "Importing foundation/env runs this process's env parse. Only the composition root reads it; every other site takes the parsed record (foundation/env/record) as a dependency.",
    severity: "error",
    from: {
      path: SRV,
      pathNot: [`${SRV}entry/(index|lifecycle)\\.ts$`, `${SRV}entry/compose/process-seams\\.ts$`],
    },
    to: { path: `${SRV}foundation/env/index\\.ts$`, dependencyTypesNot: ["type-only"] },
  },
  {
    name: "env-record-reads-no-host",
    comment:
      "The record parse takes the machine's container posture, its name and the secret-file reader as inputs, so a test root states every fact production reads. Only the process reader (foundation/env/index.ts) touches the file system, the OS or the process.",
    severity: "error",
    from: { path: `${SRV}foundation/env/record/index\\.ts$` },
    // `module` is listed because `createRequire` loads any host module past the static graph.
    to: { path: "^(node:)?(fs|fs/promises|os|process|child_process|module)$", reachable: true },
  },
  {
    name: "domain-no-host-io",
    comment:
      "A domain holds business logic; filesystem, network, process and host I/O is an infra/ adapter, and env or host facts come from foundation/ (Core-0-Architecture-and-Structure.md §3). `module` and `vm` load code past the static graph. A type from a host module stays legal.",
    severity: "error",
    from: { path: `${SRV}domain/` },
    to: {
      path: "^(node:)?(fs|fs/promises|net|http|https|http2|child_process|dgram|dns|dns/promises|tls|cluster|worker_threads|readline|readline/promises|module|vm|os|process|inspector|inspector/promises|sqlite)$",
      dependencyTypesNot: ["type-only"],
    },
  },
  {
    name: "domain-no-default-content",
    comment:
      "The composition root closes over the default-content readers and injects them, so seeders never learn where bytes come from (D160). A type the domain needs is declared in its own contract, so type-only imports are refused too.",
    severity: "error",
    from: { path: `${SRV}domain/` },
    to: { path: "^packages/default-content/" },
  },
  {
    name: "infra-no-db",
    comment: "Adapters receive database operations by injection rather than acquiring query authority.",
    severity: "error",
    from: { path: `${SRV}infra/` },
    to: { path: DB },
  },
  {
    name: "plugin-worker-no-db",
    comment:
      "Barrels can pull the database into every cold Worker boot; the backup-name matcher, the URL path reader and the driver contract are database-free leaves.",
    severity: "error",
    from: { path: `${SRV}infra/plugin-host/worker-runtime\\.ts$` },
    to: { path: DB, pathNot: `${DB}client/(backup-names|local-path|driver/contract)\\.ts$`, reachable: true },
  },
  {
    name: "local-light-worker-no-door",
    comment: "A front door widens the per-model Worker parse and heap footprint through re-exports.",
    severity: "error",
    from: { path: `${INFERENCE}backends/local-light/model-worker\\.ts$` },
    to: { path: [`${INFERENCE}index\\.ts$`, `${INFERENCE}.*/index\\.ts$`], reachable: true },
  },
  {
    name: "entry-wiring-no-query-capability",
    comment: "Composition receives inert database identities; raw query capabilities remain with physical boot and lower owners (D321).",
    severity: "error",
    from: { path: ENTRY_SOURCE, pathNot: ENTRY_DRIVER_PATTERN },
    to: {
      path: [DB, "(^|/)node_modules/(drizzle-orm|better-sqlite3)(/|$)", "^node:sqlite$"],
      pathNot: [`${DB}client/(wiring|backup-names)\\.ts$`],
    },
  },
  {
    name: "entry-wiring-no-physical-driver",
    comment: "A helper or barrel cannot launder raw boot capabilities into composition.",
    severity: "error",
    from: { path: ENTRY_SOURCE, pathNot: ENTRY_DRIVER_PATTERN },
    to: { path: ENTRY_DRIVER_PATTERN },
  },
  {
    name: "host-module-loader-confined",
    comment:
      "createRequire loads any specifier at runtime, so it walks around every db door rule; only the resolve-only sites MODULE_LOADER_RESOLVERS names may import it (D335).",
    severity: "error",
    from: { path: [SRV, DB, INFERENCE, WORKBENCH], pathNot: Object.keys(MODULE_LOADER_RESOLVERS) },
    to: { path: "^(node:)?module$" },
  },
  {
    name: "query-wiring-owner-conversion",
    comment: "Only domain query owners, the audit writer, debug registrar and transport limiter recover executable query operands.",
    severity: "error",
    from: {
      path: SRV,
      pathNot: [`${SRV}domain/`, `${SRV}foundation/observability/(audit|debug/routes)\\.ts$`, `${SRV}transport/rate-limit\\.ts$`],
    },
    to: { path: `${DB}client/(?:wiring-owner/index|wiring-capabilities)\\.ts$` },
  },
  {
    name: "query-wiring-driver-admission",
    comment: "Wiring handles borrow physical connections; non-driver entry cannot mint or recover that capability.",
    severity: "error",
    from: { path: SRV, pathNot: ENTRY_DRIVER_PATTERN },
    to: { path: `${DB}client/wiring-driver\\.ts$` },
  },
  {
    name: "query-wiring-capabilities-inside-db",
    comment:
      "The capability module also exports the boot mint, so code outside packages/db enters it only through the db doors, by any specifier or import() (D335).",
    severity: "error",
    from: { pathNot: DB },
    to: { path: `${DB}client/wiring-capabilities\\.ts$` },
  },
  {
    name: "query-wiring-contract-is-type-only",
    comment: "The inert wiring contract cannot publish executable owner conversions.",
    severity: "error",
    from: { path: `${DB}client/wiring\\.ts$` },
    to: { path: DB, dependencyTypesNot: ["type-only"] },
  },
  {
    name: "drivers-through-domain",
    comment: "Drivers call injected domain operations; the native database-backed limiter is the exact runtime exception.",
    severity: "error",
    from: { path: `${SRV}transport/`, pathNot: `${SRV}transport/rate-limit\\.ts$` },
    to: { path: [DB, `${SRV}infra/`], dependencyTypesNot: ["type-only"] },
  },
  {
    name: "job-drivers-domain-types-only",
    comment: "Job drivers receive their engine ops from the composition root and import only types from a domain front door (Tier-4 invariant 2).",
    severity: "error",
    from: { path: `${SRV}transport/jobs/` },
    to: { path: `${SRV}domain/`, dependencyTypesNot: ["type-only"] },
  },
  {
    name: "no-cross-driver",
    severity: "error",
    from: { path: `${SRV}transport/(trpc|jobs)/` },
    to: { path: `${SRV}transport/(trpc|jobs)/`, pathNot: `${SRV}transport/$1/` },
  },
] satisfies IForbiddenRuleType[];

const DOMAIN_AUTHORITY = [
  {
    name: "domain-no-cross-feature",
    comment:
      "No domain imports another (Core-0 §4). An op or port type two domains pass lives in the server ports tier (D367): a domain imports ports/<lower>.ts to use a lower domain's ops, which the generated domain-tier rules judge by rank, and any ports/<d>.needs.ts to fill a port. The one direct import edge is a codec door (D376), which the domain-codec-door rules judge by rank.",
    severity: "error",
    from: { path: `${SRV}domain/([^/]+)/` },
    to: {
      path: `${SRV}domain/([^/]+)/`,
      pathNot: [`${SRV}domain/$1/`, D117_WORKLOADS_DOOR, CODEC_DOOR],
    },
  },
  {
    name: "domain-workloads-door-types-only",
    comment: "D117: a domain imports the workloads door only for the WorkloadContribution type it registers through.",
    severity: "error",
    from: { path: `${SRV}domain/([^/]+)/`, pathNot: `${SRV}domain/workloads/` },
    to: { path: D117_WORKLOADS_DOOR, dependencyTypesNot: ["type-only"] },
  },
  {
    name: "domain-feature-front-door",
    severity: "error",
    from: { pathNot: [`${SRV}domain/`, TEST_TREES] },
    to: {
      path: `${SRV}domain/[^/]+/.+`,
      pathNot: `${SRV}domain/[^/]+/index\\.ts$`,
    },
  },
  {
    name: "tests-domain-front-door",
    comment: "A test enters a domain through its door, or reads a Spine-Testing §9 symbol from its listed owning file.",
    severity: "error",
    from: { path: TEST_TREES, pathNot: DOMAIN_TYPE_CONTRACT },
    to: {
      path: `${SRV}domain/[^/]+/.+`,
      pathNot: [`${SRV}domain/[^/]+/index\\.ts$`, CODEC_DOOR, ...TEST_CONSTANT_HOME_PATHS],
    },
  },
  {
    name: "tests-domain-type-contracts-own-internals",
    comment: "A .test-d.ts type contract may name its own domain's internal types; every other domain enters through its door.",
    severity: "error",
    from: { path: DOMAIN_TYPE_CONTRACT },
    to: {
      path: `${SRV}domain/[^/]+/.+`,
      pathNot: [`${SRV}domain/[^/]+/index\\.ts$`, CODEC_DOOR, `${SRV}domain/$1/`, ...TEST_CONSTANT_HOME_PATHS],
    },
  },
  {
    name: "domain-no-cross-verb",
    comment: "Verb operations are injected at composition; group index modules are composition points.",
    severity: "error",
    from: { path: `${SRV}domain/([^/]+)/verbs/.+\\.ts$`, pathNot: "/index\\.ts$" },
    to: {
      path: `${SRV}domain/$1/verbs/.+\\.ts$`,
      pathNot: "/index\\.ts$",
      dependencyTypesNot: ["type-only"],
    },
  },
  {
    name: "domain-no-reach-up-into-verbs",
    severity: "error",
    from: { path: `${SRV}domain/([^/]+)/(?!verbs/)[^/]+/` },
    to: { path: `${SRV}domain/$1/verbs/`, dependencyTypesNot: ["type-only"] },
  },
  {
    name: "domain-contract-types-only",
    comment:
      "A domain's contract/ is its typed surface with no logic (Core-0 §4), and every consumer that derives from it loads what it imports at runtime. A type from anywhere stays legal; a runtime import reaches only the contract itself, @orb/contracts, @orb/kit and the server primitives.",
    severity: "error",
    from: { path: `${SRV}domain/([^/]+)/contract/` },
    to: {
      path: [`${SRV}(domain|infra|foundation|transport|entry)/`, DB, INFERENCE],
      pathNot: `${SRV}domain/$1/contract/`,
      dependencyTypesNot: ["type-only"],
    },
  },
  {
    name: "domain-substrate-no-io",
    comment:
      "substrate/ holds pure feature-local helpers with zero I/O (Core-0-Architecture-and-Structure.md §4): row access lives in persistence/, a database handle comes from @orb/db only through persistence/ or a root composition file, infra/ is reached through injected ops, and the domain's own named subsystems and composition root are reached through the ops the composition root injects, never imported. A type from anywhere stays legal.",
    severity: "error",
    from: { path: `${SRV}domain/([^/]+)/(.*)substrate/` },
    to: {
      path: [DB, `${SRV}domain/.+/persistence/`, `${SRV}infra/`, `${SRV}domain/$1/[^/]+/`, `${SRV}domain/$1/(service|context)\\.ts$`],
      pathNot: [`${SRV}domain/$1/${MEDIATING_SLOTS}/`, `${SRV}domain/$1/$2substrate/`, `${SRV}domain/$1/codec/`],
      dependencyTypesNot: ["type-only"],
    },
  },
  {
    name: "domain-substrate-mediates-subsystems",
    comment: "Root composition surfaces may assemble subsystems; a verb at any depth under verbs/ receives them injected from the composition root.",
    severity: "error",
    from: {
      path: `${SRV}domain/([^/]+)/(verbs/.+|[^/]+)\\.ts$`,
      pathNot: `${SRV}domain/[^/]+/(service|index|context|workload-contributions)\\.ts$`,
    },
    to: {
      path: `${SRV}domain/([^/]+)/[^/]+/`,
      pathNot: [`${SRV}domain/$1/${FIXED_SLOTS}/`, CODEC_DOOR],
      dependencyTypesNot: ["type-only"],
    },
  },
  {
    name: "domain-teaching-contribution-compose-only",
    comment: "Teaching factories enter through domain front doors for registration at composition (D117).",
    severity: "error",
    from: { pathNot: `${SRV}domain/[^/]+/index\\.ts$` },
    to: { path: `${SRV}domain/[^/]+/teaching-contribution\\.ts$` },
  },
  {
    name: "role-data-private-decoder",
    comment: "Only the authorization kernel, projection owners and explicit SQL or wire boundaries decode opaque roles.",
    severity: "error",
    from: {
      pathNot:
        "^packages/server/src/(domain/guards/guard|domain/chat/(substrate/(member-visibility|participants-host)|persistence/role-encoding)|entry/http/auth-meta|transport/trpc/role-output)\\.ts$",
    },
    to: { path: "^packages/server/src/primitives/role-data/decode/index\\.ts$" },
  },
  {
    name: "role-data-private-registry",
    comment: "Only role capture and decoding may access the private role registry.",
    severity: "error",
    from: { pathNot: "^packages/server/src/primitives/role-data/(index|decode/index)\\.ts$" },
    to: { path: "^packages/server/src/primitives/role-data/registry\\.ts$" },
  },
  {
    name: "role-data-capture-owners",
    comment: "Actual row/input owners and closed SQL enumerators capture roles; capture does not mint authority.",
    severity: "error",
    from: {
      pathNot:
        "^packages/server/src/(domain/(admin/persistence/queries|automation/persistence/canon-reads|databank/persistence/scope|sessions/verbs/(validate|load-user-by-id|provision-identity)|chat/(persistence/(queries|participants-read)|verbs/(edit|read|participants|start-chat)))|entry/(auth/seam|compose/chat))\\.ts$",
    },
    to: { path: "^packages/server/src/primitives/role-data/index\\.ts$" },
  },
  {
    name: "role-data-wire-output-owners",
    comment: "Role serialization belongs to transport output parsers, not domain unwrap APIs.",
    severity: "error",
    from: { pathNot: "^packages/server/src/transport/trpc/routers/(admin|chat|sessions|invites)\\.ts$" },
    to: { path: "^packages/server/src/transport/trpc/role-output\\.ts$" },
  },
  {
    name: "system-theme-writes-boot-only",
    comment: "Only the boot seeder receives ownerless palette write authority (D328).",
    severity: "error",
    from: { pathNot: `${SRV}domain/settings/seed-themes\\.ts$` },
    to: { path: `${SRV}domain/settings/persistence/system-themes\\.ts$` },
  },
  {
    name: "system-preset-writes-boot-only",
    comment: "Only the boot seeder receives ownerless default-preset write authority (D328).",
    severity: "error",
    from: { pathNot: `${SRV}domain/preset/seed\\.ts$` },
    to: { path: `${SRV}domain/preset/persistence/system-default\\.ts$` },
  },
  {
    name: "system-seed-writes-no-forwarding",
    comment: "Source-bearing exports cannot forward private seed writes (D328).",
    severity: "error",
    from: {},
    to: { path: `${SRV}domain/(settings/persistence/system-themes|preset/persistence/system-default)\\.ts$`, dependencyTypes: ["export"] },
  },
  {
    name: "chat-engine-authority-context",
    comment: "The turn engine receives frozen facts and bound ports, never request authority, even through type edges or barrels (D19).",
    severity: "error",
    from: { path: "^packages/server/src/domain/chat/engine/" },
    to: { path: "^packages/server/src/domain/chat/(context|contract/context|guard)\\.ts$", reachable: true },
  },
  {
    name: "domain-no-cross-subsystem",
    comment:
      "A named subsystem reaches another only through the ops the composition root injects. persistence/ is database access (Core-0 §4), so it reaches no subsystem at all.",
    severity: "error",
    from: {
      path: `${SRV}domain/([^/]+)/([^/]+)/`,
      pathNot: [`${SRV}domain/[^/]+/${MEDIATING_SLOTS}/`],
    },
    to: {
      path: `${SRV}domain/([^/]+)/([^/]+)/`,
      pathNot: [`${SRV}domain/$1/$2/`, `${SRV}domain/[^/]+/${FIXED_SLOTS}/`],
      dependencyTypesNot: ["type-only"],
    },
  },
] satisfies IForbiddenRuleType[];

// The domain tier rules, generated from DOMAIN_TIERS: one per row, so a file a row places imports a use port
// (`ports/<folder>.ts`) only of its own folder or of a folder ranked strictly below the row. A `.needs.ts` port is
// filled by an implement edge, lawful at any rank, so no rule reads it. A row's rule skips the longer rows inside it,
// which carry their own rank. A tier's rules warn until its `enforced` flag is set.
const PORTS = `${SRV}ports/`;
const USE_PORT = `${PORTS}[^/.]+\\.ts$`;
const rowPattern = (row: string): string => {
  const file = row.endsWith(".ts");
  const path = file || row.endsWith("/") ? row : `${row}/`;
  return `${SRV}domain/${path.replaceAll(".", "\\.")}${file ? "$" : ""}`;
};
const DOMAIN_TIER_RULES = DOMAIN_ROWS.map((rank): IForbiddenRuleType => {
  const lawful = [rank.folder, ...PLACED_FOLDERS.filter((below) => ranksBelow(below, rank)).map(({ folder }) => folder)];
  const inside = rowsInside(rank.row);
  return {
    name: `domain-tier-${rank.tier}-${rank.row.replace(/\/$/u, "").replaceAll(/[/.]/gu, "-")}`,
    severity: tierEnforced(rank) ? "error" : "warn",
    from: { path: rowPattern(rank.row), ...(inside.length > 0 ? { pathNot: inside.map(rowPattern) } : {}) },
    to: { path: USE_PORT, pathNot: `${PORTS}(?:${lawful.join("|")})\\.ts$` },
  };
});
// The ports file rules, generated from DOMAIN_TIERS like the tier rules: a ports file, use or needs, imports another
// ports file only of a folder ranked strictly below the folder it serves (D367), never its own rank or higher, so every
// edge between ports files points down the tiers. One rule per placed folder; a name is unique per rule.
const portsFileOf = (folders: readonly string[]): string => `${PORTS}(?:${folders.join("|")})(?:\\.needs)?\\.ts$`;
const PORTS_FILE_RULES = PLACED_FOLDERS.map((rank): IForbiddenRuleType => {
  const lower = PLACED_FOLDERS.filter((below) => ranksBelow(below, rank)).map(({ folder }) => folder);
  return {
    name: `ports-file-imports-lower-ports-${rank.folder}`,
    comment: "A ports file imports a ports file only of a strictly lower DOMAIN_TIERS rank (D367).",
    severity: "error",
    from: { path: portsFileOf([rank.folder]) },
    to: { path: `${PORTS}[^/]+\\.ts$`, ...(lower.length > 0 ? { pathNot: portsFileOf(lower) } : {}) },
  };
});
// The rest of D367's ports clauses: a ports file imports only contracts, kit, server primitives and other ports files,
// never infra, foundation, a domain, `@orb/db` or a platform module; and every ports file is named for a placed folder,
// so the tier rules above judge it.
const PORTS_FILE = `${PORTS}[^/]+\\.ts$`;
const PLACED_PORTS_FILE = portsFileOf(PLACED_FOLDERS.map(({ folder }) => folder));
const PORTS_SHAPE_RULES: readonly IForbiddenRuleType[] = [
  {
    name: "ports-file-imports-shared-homes",
    comment: "A ports file imports only @orb/contracts, @orb/kit, server primitives and ports files (D367).",
    severity: "error",
    from: { path: PORTS_FILE },
    to: { pathNot: `^packages/(?:contracts|kit)/src/|${SRV}primitives/|${PORTS}` },
  },
  {
    name: "ports-file-placed-folder",
    comment: "A ports file is named for a DOMAIN_TIERS folder, `<folder>.ts` or `<folder>.needs.ts` (D367).",
    severity: "error",
    from: { path: PORTS_FILE, pathNot: PLACED_PORTS_FILE },
    to: {},
  },
  {
    name: "ports-file-placed-folder-reader",
    comment: "A module imports only a ports file named for a DOMAIN_TIERS folder (D367).",
    severity: "error",
    from: {},
    to: { path: PORTS_FILE, pathNot: PLACED_PORTS_FILE },
  },
];
// The codec door rules (D376), generated from DOMAIN_TIERS like the tier rules: a file a row places imports another
// domain's codec door only when that domain ranks strictly below the row, so a codec that embeds another entity, and
// an aggregator that calls each codec, use only lower codecs. They are errors at once: codec edges started at zero.
const DOMAIN_CODEC_DOOR_RULES = DOMAIN_ROWS.map((rank): IForbiddenRuleType => {
  const lawful = [rank.folder, ...PLACED_FOLDERS.filter((below) => ranksBelow(below, rank)).map(({ folder }) => folder)];
  const inside = rowsInside(rank.row);
  return {
    name: `domain-codec-door-${rank.row.replace(/\/$/u, "").replaceAll(/[/.]/gu, "-")}`,
    comment: "A domain uses another domain's codec only downward by DOMAIN_TIERS rank (D376).",
    severity: "error",
    from: { path: rowPattern(rank.row), ...(inside.length > 0 ? { pathNot: inside.map(rowPattern) } : {}) },
    to: { path: CODEC_DOOR, pathNot: `${SRV}domain/(?:${lawful.join("|")})/` },
  };
});
const CODEC_PLACEMENT = [
  {
    name: "domain-codec-pure",
    comment:
      "A codec is pure parse, serialize and content identity (D376): it reaches its own codec files, lower codec doors, the server primitives, contracts and kit, and nothing with I/O or domain state.",
    severity: "error",
    from: { path: `${SRV}domain/([^/]+)/codec/` },
    to: {
      path: [`${SRV}(?:entry|transport|infra|foundation)/`, `${SRV}domain/`, DB, INFERENCE],
      pathNot: [`${SRV}domain/$1/codec/`, CODEC_DOOR],
    },
  },
  {
    name: "serde-spine-holds-only-lib",
    comment: "primitives/serde/ holds only the domain-free spine in lib/; an entity's codec lives in its domain's codec/ (D376).",
    severity: "error",
    from: { path: `${SRV}primitives/serde/(?!lib/)` },
    to: {},
  },
  {
    name: "serde-spine-imports-only-lib",
    comment: "Nothing imports a module under primitives/serde/ outside lib/: an entity's codec lives in its domain's codec/ (D376).",
    severity: "error",
    from: {},
    to: { path: `${SRV}primitives/serde/(?!lib/)` },
  },
  {
    name: "server-codec-only-in-a-domain",
    comment: "A codec/ folder sits only directly in a server domain, as domain/<d>/codec/ (D376).",
    severity: "error",
    from: { path: `${SRV}(?!domain/[^/]+/codec/).*/codec/` },
    to: {},
  },
] satisfies IForbiddenRuleType[];
const DOMAIN_PLACEMENT: IForbiddenRuleType = {
  name: DOMAIN_PLACEMENT_RULE,
  comment: "Every server domain folder has a DOMAIN_TIERS row: an unplaced folder has no rank to judge its server edges by.",
  severity: ANY_TIER_ENFORCED ? "error" : "warn",
  from: { path: `${SRV}domain/(?!(?:${PLACED_FOLDERS.map(({ folder }) => folder).join("|")})/)([^/]+)/` },
  to: { path: SRV, pathNot: `${SRV}domain/$1/` },
};

// A script that reads an inference internal the public door does not export: per script, each file it reaches and why.
const SCRIPT_INFERENCE_REACHES = {
  "scripts/measure-local-light-query.ts": {
    "packages/inference/src/backends/local-light/local-light-copy.ts":
      "LOADED_MARKER_PREFIX: the harness links a model cache without the loaded markers, so a cold scenario starts cold, and reads the prefix the backend writes them under",
  },
} as const satisfies Readonly<Record<string, Readonly<Record<string, string>>>>;

// A mint module and the only modules that may import it, each with the reason. An importer key is a file, or a
// directory with its trailing slash that admits every module under it. One policy (`mintImporterRules`) turns each row
// into its rule, `mint-importers-<row>`. A row names a module, never a symbol: a module that holds two mints admits the
// importers of both. A barrel or re-export of the mint is an import like any other, so it cannot widen the list.
interface MintRow {
  readonly mint: string;
  readonly importers: Readonly<Record<string, string>>;
  // The test trees mint their own fixtures through it.
  readonly tests: boolean;
  // `free`: a type-only import names the minted type and builds nothing. `refused`: the module's types are themselves
  // the authority, so only the listed importers may name them.
  readonly typeImports: "free" | "refused";
}

export const MINT_IMPORTERS = {
  "turn-route": {
    mint: "packages/inference/src/contract/turn-route.ts",
    importers: {
      "packages/inference/src/roles/turn-ask.ts":
        "mintTurnAsk: each send family's builder folds its raw ingredients and mints the one ask the send and every preview read",
      "packages/inference/src/roles/turn-route.ts": "mintTurnRoute: the turn-route door is the one place a route is chosen for an ask",
    },
    tests: false,
    typeImports: "free",
  },
  words: {
    mint: "packages/inference/src/contract/words.ts",
    importers: {
      "packages/inference/src/roles/words.ts": "WORD_EXPANSION: the word-list expansion mints every WordedIntent a chat turn sends",
      "packages/inference/src/roles/side-gen.ts": "WORD_EXPANSION: a side generation states no word list, so it mints its intent with no drops",
      "packages/inference/src/backends/openai-compat/phrase-ban.ts":
        "reshapedIntent: a phrase-ban reshaping carries the expansion the turn already minted, never a new one",
      "packages/inference/src/contract/resolved.ts":
        "isWorded and reshapedIntent: stating an intent on a connection carries the expansion the turn already minted, never a new one",
    },
    tests: false,
    typeImports: "free",
  },
  "catalog-dial": {
    mint: "packages/inference/src/contract/catalog-dial.ts",
    importers: {
      "packages/inference/src/catalog/mirror.ts": "mintCatalogDial: the mirror dials on its warm's own signal",
      "packages/inference/src/catalog/listing.ts": "mintCatalogDial: a draft listing dials on the request's signal",
      "packages/inference/src/backends/anthropic-messages/index.ts": "mintCatalogDial: the backend's list door dials on the request's signal",
      "packages/inference/src/backends/google/index.ts": "mintCatalogDial: the backend's list door dials on the request's signal",
      "packages/inference/src/roles/shared-catalog-reads.ts": "sharedCatalogDial: the shared reads dial on a cancel no caller holds and hand out no dial",
      "packages/inference/src/roles/runtime-reads.ts": "sharedCatalogDial: the runtime's shared reads dial as the shared catalog reads do",
    },
    tests: true,
    typeImports: "free",
  },
  "model-table-ids": {
    mint: "packages/inference/src/capability/sources/models/ids.ts",
    importers: {
      "packages/inference/src/capability/sources/models/":
        "idsWhere and idsOfKeys: each vendor table mints the ids of the models it keys; a curated or measured row file that imported the mint could brand an id list it wrote itself",
    },
    tests: false,
    typeImports: "free",
  },
  principal: {
    mint: "packages/server/src/entry/auth/principal-mint.ts",
    importers: {
      "packages/server/src/entry/auth/seam.ts": "the request seam mints the Principal of an authenticated request (D1)",
      "packages/server/src/entry/compose/chat.ts": "the frozen-host bridge mints the Principal a frozen turn runs as (D40)",
    },
    tests: false,
    typeImports: "refused",
  },
  // A security row: the module's function is the authority. Refusing type imports costs nothing, because the minted
  // type is declared in `@orb/contracts/identity`, which every holder imports instead.
  "request-principal": {
    mint: "packages/server/src/entry/auth/request-principal-mint.ts",
    importers: {
      "packages/server/src/entry/auth/seam.ts":
        "the request seam mints the Principal of a request whose cookie, SSO header or owner-fallback path refused a disabled account, the read `ownFunderOf` trusts",
    },
    tests: false,
    typeImports: "refused",
  },
  "viewer-visibility": {
    mint: "packages/server/src/domain/chat/substrate/viewer-visibility-registry.ts",
    importers: {
      "packages/server/src/domain/chat/verbs/resolve-viewer-visibility.ts": "the one resolver mints every viewer visibility answer",
      "packages/server/src/domain/chat/persistence/plugin-reads.ts": "the plugin canon read takes an answer from its caller and checks it",
    },
    tests: false,
    typeImports: "refused",
  },
  "boot-grant": {
    mint: "packages/db/src/client/wiring-boot.ts",
    importers: {
      "packages/server/src/entry/lifecycle.ts": "mints the cross-owner boot grant once and hands it to the boot steps (D335)",
      "tooling/src/seed/": "seed tools run the same boot steps against the database they build",
      "tests/support/": "the testkit boots whole servers through the boot steps and hands suites the grant through `bootGrantFor`",
    },
    tests: false,
    typeImports: "refused",
  },
  "owned-character": {
    mint: "packages/server/src/domain/import/substrate/owned-character.ts",
    importers: {
      "packages/server/src/domain/import/loader/profile-ownership.ts":
        "resolveOwnedCharacter: the dry run's card, current-card and orphan lookups each pair their answer with the owner they were scoped by",
      "packages/server/src/domain/import/verbs/import-chat-bundle.ts":
        "resolveOwnedCharacter: each restored seat pairs the owner-scoped lookup's answer with that owner, and the primary is the dedup's witness",
    },
    tests: false,
    typeImports: "free",
  },
  "owned-asset": {
    mint: "packages/server/src/domain/chat/substrate/owned-asset.ts",
    importers: {
      "packages/server/src/domain/chat/verbs/participants.ts":
        "resolveOwnedAsset: setChatBackground mints the witness at its own-asset read, and the owned background guard takes only that",
    },
    tests: false,
    typeImports: "free",
  },
  "corpus-playback": {
    mint: "tests/support/iso/corpus-playback.ts",
    importers: {
      "tests/support/iso/corpus-admission.ts": "admitCorpusCapture: validated hydration admits each capture it parsed",
      "tests/support/node/corpus-capture.ts": "admitCorpusCapture: the real root producer admits the capture it just recorded",
      "tests/support/iso/corpus-read-responder.ts": "readCorpusCapture: playback reads an admitted capture back by its identity",
    },
    tests: false,
    typeImports: "free",
  },
} as const satisfies Readonly<Record<string, MintRow>>;

const exactPath = (path: string): string => `^${RegExp.escape(path)}$`;
const importerPath = (path: string): string => (path.endsWith("/") ? `^${RegExp.escape(path)}` : exactPath(path));

function mintImporterRules(rows: Readonly<Record<string, MintRow>>): IForbiddenRuleType[] {
  return Object.entries(rows).map(([name, { mint, importers, tests, typeImports }]) => ({
    name: `mint-importers-${name}`,
    comment: `${mint} is a mint: only the modules MINT_IMPORTERS lists for it import it, so no other module builds what it mints.`,
    severity: "error",
    from: { pathNot: [exactPath(mint), ...Object.keys(importers).map(importerPath), ...(tests ? [TEST_TREES] : [])] },
    to: typeImports === "free" ? { path: exactPath(mint), dependencyTypesNot: ["type-only", "type-import"] } : { path: exactPath(mint) },
  }));
}

const PROVIDERS_PUBLIC_SURFACE_COMMENT = "Deep imports bypass the public inference surface and can expose credential-bearing backend internals.";

const EXECUTOR_BOUNDARIES = [
  {
    name: "providers-public-surface-only",
    comment: PROVIDERS_PUBLIC_SURFACE_COMMENT,
    severity: "error",
    from: { pathNot: [INFERENCE, TEST_TREES, ...Object.keys(SCRIPT_INFERENCE_REACHES).map((path) => `^${RegExp.escape(path)}$`)] },
    to: {
      path: INFERENCE,
      pathNot: `${INFERENCE}index\\.ts$`,
    },
  },
  ...Object.entries(SCRIPT_INFERENCE_REACHES).map(
    ([script, files]): IForbiddenRuleType => ({
      name: `providers-public-surface-only-listed-${withoutExtension(script.replace(/^scripts\//u, "")).replaceAll("/", "-")}`,
      comment: PROVIDERS_PUBLIC_SURFACE_COMMENT,
      severity: "error",
      from: { path: `^${RegExp.escape(script)}$` },
      to: {
        path: INFERENCE,
        pathNot: [`${INFERENCE}index\\.ts$`, ...Object.keys(files).map((file) => `^${RegExp.escape(file)}$`)],
      },
    }),
  ),
  {
    name: "inference-area-classified",
    comment:
      "Every inference module sits in an area INFERENCE_TIERS places, or is the package door (ADR 0015); a loose root file or an unplaced area would relay an edge past every tier rule.",
    severity: "error",
    from: {},
    to: {
      path: INFERENCE,
      pathNot: [`${INFERENCE}(${INFERENCE_TIERS.map(({ area }) => area).join("|")})/`, `${INFERENCE}index\\.ts$`],
    },
  },
  ...mintImporterRules(MINT_IMPORTERS),
  {
    name: "inference-sibling-door",
    comment:
      "An inference module is one door (inference-tiers.ts): a sibling enters it through its index.ts, relative or aliased, so its internals stay its own.",
    severity: "error",
    from: { path: `${INFERENCE}(${INFERENCE_MODULE})` },
    to: { path: INFERENCE, pathNot: [`${INFERENCE}$1`, ...INFERENCE_DOORS] },
  },
  {
    name: "inference-loose-file-sibling-door",
    comment: "A file directly under a grouping area is its own module and enters every other module through its door.",
    severity: "error",
    from: { path: `${INFERENCE}${INFERENCE_GROUPING}/[^/]+\\.ts$` },
    to: { path: INFERENCE, pathNot: INFERENCE_DOORS },
  },
  {
    name: "tests-providers-public-surface-only",
    comment: "A test enters inference through its public surface, or reads a listed Spine-Testing §9 symbol from its owning file.",
    severity: "error",
    from: { path: TEST_TREES },
    to: {
      path: INFERENCE,
      pathNot: [`${INFERENCE}index\\.ts$`, ...TEST_CONSTANT_HOME_PATHS],
    },
  },
  {
    name: "workbench-public-surface-only",
    comment: "The buddy's bash runtime (D363) is entered through its public surface; its sandbox internals stay behind the door.",
    severity: "error",
    from: { pathNot: ["^packages/workbench/", "^tooling/", TEST_TREES] },
    to: { path: WORKBENCH, pathNot: `${WORKBENCH}index\\.ts$` },
  },
  ...withListedCopies("workbench", {
    name: "tests-workbench-public-surface-only",
    comment: "A test enters the workbench through its public surface, reads a listed Spine-Testing §9 symbol from its owning file, or names its reach.",
    from: TEST_TREES,
    to: WORKBENCH,
    toNot: [`${WORKBENCH}index\\.ts$`, ...TEST_CONSTANT_HOME_PATHS],
    runtime: false,
  }),
  {
    name: "workbench-importers-buddy-only",
    comment: "Inside the server only the buddy domain and the compose root run the bash runtime (D363); a transport reads its data through the buddy door.",
    severity: "error",
    from: { path: SRV, pathNot: [`${SRV}domain/buddy/`, `${SRV}entry/compose/`] },
    to: { path: "^packages/workbench/" },
  },
  {
    name: "credential-firewall-openrouter-not-agent-sdk",
    comment: "Hosted execution paths must not reach subscription credentials, including through shared helpers (D8).",
    severity: "error",
    from: {
      // An OpenRouter module is judged by its file or directory name, not its location, so a move keeps it in scope.
      path: [`${INFERENCE}backends/([^/]+)/`, `${INFERENCE}(?:.*/|)openrouter[^/]*(?:/|$)`],
      pathNot: `${INFERENCE}backends/agent-sdk/`,
    },
    to: { path: `${INFERENCE}backends/agent-sdk/`, reachable: true },
  },
  {
    name: "persistence-no-io",
    comment: "Persistence cannot import Node built-ins; compiler and lint policies govern global operations such as fetch.",
    severity: "error",
    from: { path: `${SRV}domain/[^/]+/persistence/` },
    to: { dependencyTypes: ["core"] },
  },
  {
    name: "stats-no-vector-tables",
    comment: "Economics shares no table with semantics: the spend writer and the stats reader stay off the vector schema.",
    severity: "error",
    from: { path: `${SRV}domain/(?:stats|spend)/` },
    to: { path: `${DB}schema/embeddings` },
  },
] satisfies IForbiddenRuleType[];

const TOOLING_BOUNDARIES = [
  {
    name: "tooling-subprocess-import-owner",
    comment: "Tooling creates subprocesses through proc; direct raw imports and re-exports belong only to that owner.",
    severity: "error",
    from: { path: "^tooling/src/", pathNot: "^tooling/src/floor/process/proc\\.ts$" },
    to: {
      path: ["^(?:node:)?child_process$", "(?:^|/)node_modules/cross-spawn(?:/|$)"],
      dependencyTypesNot: ["type-only", "type-import"],
    },
  },
  {
    name: "tooling-internal-direction",
    comment: "Tools consume sibling public doors; the shared floor remains directly accessible.",
    severity: "error",
    from: { path: "^tooling/src/([^/]+)/" },
    to: {
      path: "^tooling/src/([^/]+)/",
      pathNot: ["^tooling/src/$1/", "^tooling/src/[^/]+/index\\.ts$", "^tooling/src/floor/"],
    },
  },
  {
    name: "tooling-cli-via-index",
    comment: "CLI dispatch consumes its own public API rather than coupling argv handling to internals.",
    severity: "error",
    from: { path: "^tooling/src/([^/]+)/cli\\.ts$" },
    to: { path: "^tooling/src/$1/", pathNot: "^tooling/src/$1/index\\.ts$" },
  },
  {
    name: "tooling-shared-floor",
    severity: "error",
    from: { path: "^tooling/src/floor/" },
    to: { path: "^tooling/src/", pathNot: "^tooling/src/floor/" },
  },
  {
    name: "package-subpath-crossing",
    comment: "A narrow leaf exception avoids a barrel that would violate another bounded graph.",
    severity: "error",
    from: { path: SUBPATH_IMPORTER, pathNot: SUBPATH_LEAF_IMPORTERS },
    to: { dependencyTypes: ["aliased-subpath-import"], path: SUBPATH_INTERNALS, pathNot: ["^$1/", "/index\\.ts$"] },
  },
  {
    name: "package-parent-climb",
    comment:
      "Inside a package's src, a relative import climbs at most one directory; a deeper target is named by `#src/` or its module's front door (Core-0 §1). `$1` is the src root and `$1$2` the importer's grandparent directory, so a target outside src is outside the rule.",
    severity: "error",
    from: { path: "^(packages/[^/]+/src/)(.*/|)[^/]+/[^/]+$" },
    to: { dependencyTypes: ["local"], dependencyTypesNot: ["aliased-subpath-import"], path: "^$1", pathNot: "^$1$2" },
  },
] satisfies IForbiddenRuleType[];

const HYGIENE = [
  {
    name: "not-to-test",
    comment:
      "Covers every file of a package or of tooling, and the root files a test loads, because the test rules read a test's own imports and rely on no production file reaching test code.",
    severity: "error",
    from: { path: ["^packages/", "^tooling/", ...ROOT_FILE_PATHS] },
    to: { path: [TEST_SIDE_TREES, TEST_FILES] },
  },
  {
    name: "not-to-unresolvable",
    comment:
      "Vite emits this exact WASM asset request as a URL; the client build verifies the emitted binary. `codemod:*` modules exist only inside the codemod CLI sandbox; `codemod jssg test` verifies them.",
    severity: "error",
    from: {},
    to: { couldNotResolve: true, pathNot: ["^@jitl/quickjs-ng-wasmfile-release-sync/wasm\\?url$", "^codemod:"] },
  },
  {
    name: "no-duplicate-dep-types",
    comment: "Peer+dev supplies local checks without bundling the consumer runtime; extra runtime declarations remain duplicates.",
    severity: "error",
    from: {},
    to: {
      moreThanOneDependencyType: true,
      dependencyTypes: ["npm", "npm-optional", "npm-bundled"],
      dependencyTypesNot: ["type-only"],
    },
  },
  {
    name: "not-to-dev-dep",
    comment: "Ambient declarations emit no runtime; peer+dev dependencies receive their runtime from the consumer.",
    severity: "error",
    from: { path: "^packages/[^/]+/src/", pathNot: [TEST_FILES, "\\.d\\.ts$"] },
    to: {
      dependencyTypes: ["npm-dev"],
      dependencyTypesNot: ["type-only", "npm-peer"],
      pathNot: ["node_modules/@types/"],
    },
  },
  {
    name: "no-orphans",
    comment:
      "Knip owns full liveness; guests reach the published plugin surface from outside the tree, and showcase guest entries are consumed as source bytes by compilePluginDirectory.",
    severity: "warn",
    from: {
      path: "^(?:packages|tooling)/",
      orphan: true,
      pathNot: ["\\.d\\.ts$", "/index\\.ts$", ...PLUGIN_SURFACE.map((entry) => `^${RegExp.escape(entry.path)}`)],
    },
    to: {},
  },
] satisfies IForbiddenRuleType[];

// What a module must reach. A required rule proves the kit or the composition is used; the forbidden rules prove
// nothing else is.
const RUNNER_TEST_FILES = `(?:${TEST_KIND_DEFINITIONS.filter(({ family }) => family === "unit" || family === "integration" || family === "contract")
  .map(({ suffix }) => escapeRegex(suffix))
  .join("|")})$`;
const REQUIRED = [
  {
    name: "tests-node-run-through-testkit",
    comment:
      "A Vitest file outside the testkit reaches the testkit's composed test (`@orb/testkit/node` or `@orb/testkit/tooling`), so its fixtures, clock and ids are the kit's.",
    severity: "error",
    module: { path: `^tests/.*${RUNNER_TEST_FILES}`, pathNot: "^tests/support/" },
    to: { path: "^tests/support/node/(?:index|fixtures|tool-fixtures)\\.ts$", reachable: true },
  },
  {
    name: "tests-ct-mount-through-testkit",
    comment: "A component test takes its mount from the testkit's CT door (`@orb/testkit/ct-corpus`).",
    severity: "error",
    module: { path: "^tests/.*\\.ct\\.tsx$" },
    to: { path: "^tests/support/node/ct-corpus\\.ts$" },
  },
  {
    name: "tests-story-mounts-through-testkit",
    comment: "A story mounts under the testkit's browser providers (Spine-Testing §7), itself or through the story it composes.",
    severity: "error",
    module: { path: "^tests/(?!support/).*-stories\\.tsx$" },
    to: { path: TEST_BROWSER_SUPPORT, reachable: true },
  },
  {
    name: "tests-server-int-through-composed-root",
    comment: "A server integration file outside the persistence tier reaches the composed root (`@orb/testkit/node/composed`).",
    severity: "error",
    module: { path: "^tests/server/.*\\.int\\.test\\.ts$", pathNot: "/persistence/" },
    to: { path: "^tests/support/node/composed\\.ts$", reachable: true },
  },
  {
    name: "domain-door-forwards-service",
    comment: "A domain's door imports its own service.ts, the domain's one composition root (Core-0 §4).",
    severity: "error",
    module: { path: `${SRV}domain/([^/]+)/index\\.ts$` },
    to: { path: `${SRV}domain/$1/service\\.ts$` },
  },
  {
    name: "domain-service-reads-contract",
    comment: "A domain's service.ts types itself from its own contract/ (Core-0 §4).",
    severity: "error",
    module: { path: `${SRV}domain/([^/]+)/service\\.ts$` },
    to: { path: `${SRV}domain/$1/contract/` },
  },
  {
    name: "entry-process-reaches-composition",
    comment: "Each process entry reaches the composition root.",
    severity: "error",
    module: { path: `${ENTRY_SOURCE}(?:index|lifecycle|reset-owner-password)\\.ts$` },
    to: { path: `${ENTRY_SOURCE}compose/(?:index|process-seams)\\.ts$`, reachable: true },
  },
] satisfies IRequiredRuleType[];

const config = {
  extends: "dependency-cruiser/configs/recommended-strict",
  required: REQUIRED,
  forbidden: [
    ...TEST_WORLDS,
    ...PACKAGE_DIRECTION,
    ...CAKE_RULES,
    ...FOLDER_CYCLE_RULES,
    ...INSTABILITY_RULES,
    ...NATIVE_CHECKS,
    ...LAYER_DIRECTION,
    ...CLIENT_BOUNDARIES,
    ...UI_SATELLITE_OWNERS,
    UI_FRAME_MARKDOWN_FRAME_ONLY,
    ...SERVER_AUTHORITY,
    ...DOMAIN_AUTHORITY,
    ...DOMAIN_TIER_RULES,
    ...PORTS_FILE_RULES,
    ...PORTS_SHAPE_RULES,
    ...DOMAIN_CODEC_DOOR_RULES,
    ...CODEC_PLACEMENT,
    DOMAIN_PLACEMENT,
    ...EXECUTOR_BOUNDARIES,
    ...TOOLING_BOUNDARIES,
    ...HYGIENE,
  ],
  options: {
    // Native caches do not invalidate dependency manifests or installed package resolution.
    cache: false,
    tsPreCompilationDeps: true,
    detectImportsInAmbientModules: true,
    // Current cycle, orphan and reachability rules still require those analyses.
    skipAnalysisNotInRules: true,
    // Host builtin lookups acquire the same capability as an import.
    detectProcessBuiltinModuleCalls: true,
    // The source is ESM with CJS only in spawned helper strings; no AMD exists, and the native compiler drops it.
    moduleSystems: ["es6", "cjs"],
    enhancedResolveOptions: {
      extensions: [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".json"],
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      mainFields: ["module", "main", "types", "typings"],
    },
    // TypeScript owns declaration-relative resolution; retain the public bridge edge only.
    doNotFollow: { path: ["node_modules", SERVER_ROOT] },
    exclude: {
      path: [
        "^packages/[^/]+/dist/(?!router-types/packages/server/src/index\\.d\\.ts$)",
        "^playwright/\\.cache/",
        "^tooling/src/snap/lib/devtools-frontend/",
        "^tooling/src/codemods/[^/]+/tests[^/]*/",
      ],
    },
  },
} satisfies IConfiguration;

/** Every path or path pattern the admission tables name, by table, and the test-constant rows with their reasons:
 *  `tests/tooling/native-config-paths.test.ts` fails a row that names nothing, since a moved file leaves its row silent. */
export const ADMISSIONS = {
  TEST_CONSTANT_HOMES,
  paths: {
    ENTRY_DRIVERS: Object.keys(ENTRY_DRIVERS).map((name) => `packages/server/src/entry/${name}`),
    MINT_IMPORTERS: Object.values(MINT_IMPORTERS).flatMap(({ mint, importers }) => [
      mint,
      ...Object.keys(importers).map((importer) => importer.replace(/\/$/u, "")),
    ]),
    MODULE_LOADER_RESOLVERS: Object.keys(MODULE_LOADER_RESOLVERS),
    NODE_TEST_SIDE_FILES: Object.keys(NODE_TEST_SIDE_FILES),
    ROOT_FILES_TESTS_LOAD: Object.keys(ROOT_FILES_TESTS_LOAD),
    MOUNT_SUPPORT_FILES: Object.keys(MOUNT_SUPPORT_FILES),
    MOUNT_HELPER_FILES: Object.keys(MOUNT_HELPER_FILES),
    BROWSER_PACKAGE_ROOT_FILES: Object.keys(BROWSER_PACKAGE_ROOT_FILES),
    SUBPATH_LEAF_IMPORTERS,
    ROWS_IMPORTERS,
    TEST_CONSTANT_HOMES: Object.keys(TEST_CONSTANT_HOMES),
    SERVER_TEST_REACHES: Object.entries(SERVER_TEST_REACHES).flatMap(([test, modules]) => [
      test,
      ...Object.keys(modules).map((module) => `packages/server/src/${module}`),
    ]),
    PACKAGE_TEST_REACHES: Object.entries(PACKAGE_TEST_REACHES).flatMap(([test, modules]) => [test, ...Object.keys(modules)]),
    SCRIPT_INFERENCE_REACHES: Object.entries(SCRIPT_INFERENCE_REACHES).flatMap(([script, modules]) => [script, ...Object.keys(modules)]),
  },
} as const;

export default config;
