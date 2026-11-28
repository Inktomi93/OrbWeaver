// Members with no production caller on purpose: an external caller reaches them. Every scan reports these apart
// from the unwired members, each with its reason, through sortDeliberate. `member: null` covers every member of the home, and a
// `directory` entry covers every home of every file under it.
//
// - An entry is stale when its file, home or member is gone from the tree (staleDeliberate, which every consuming scan
//   reports and fails on in the tree that holds this list), or when it excuses no finding in any consuming scan (excusedNothing). That check reads each consumer's
//   report and judges those one root wrote, at HEAD or at a commit only prose separates from it. A skipped consumer may
//   be the one scan that applies an entry, so with any report skipped an entry no judged report applied is unjudged,
//   never stale. Each reason's cites resolve through the comment cite grammar
//   (tests/tooling/doc/comment-path-citations.repo.int.test.ts).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { Declaration, Node, SourceFile } from "@typescript/native/ast";
import {
  getNameOfDeclaration,
  isClassDeclaration,
  isEnumDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isObjectLiteralExpression,
  isPrivateIdentifier,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeReferenceNode,
  isVariableStatement,
} from "@typescript/native/ast";
import { runGit } from "../floor/git/git.ts";
import type { JudgedEntry, JudgedSplit } from "./judged.ts";
import { sortJudged } from "./judged.ts";
import { NativeWorld } from "./native.ts";

/** One home's members, or with `member: null` all of them; or every home under a `directory`. */
export type DeliberateEntry =
  | { readonly file: string; readonly home: string; readonly member: string | null; readonly reason: string }
  | { readonly directory: string; readonly reason: string };

const AGENT_CALLED =
  "the dev-only `globalThis.__orb` agent bridge: browser-driving agents call this accessor through `--eval` and scenario scripts, and no typed caller in the tree does";
const AGENT_READ =
  "the dev-only `globalThis.__orb` agent bridge: browser-driving agents read this result member through `--eval` and scenario scripts, and no typed reader in the tree does";
const AGENT_PROJECTION =
  "the dev-only `globalThis.__orb` agent bridge: the tooling reads this record through its own validated projection of it, whose members the client declaration does not own";
const SETTLE_SIGNAL = "docs/law/Spine-Testing.md: a suite waits on the composed root's actual settle signal, never a delay";
const PUBLISHED_API = "D266: the published plugin SDK surface; guest plugins outside the tree read and write it";
const DORMANT_AGENTS = "D60: the design of record for agent principals; the admin view carries an agent's kind and owner for that rebuild";
const KIND_PER_USE = "D350: the asset list carries every kind an asset is used as";
const RAW_KV_INSERT =
  "packages/server/src/domain/plugin/persistence/plugin-kv.ts creates a row only through one raw INSERT … SELECT, so the per-plugin key cap rides the write as a subquery (.claude/rules/db.md, Writes); raw SQL text is no column site";
const ROSTER_PRESET_OPS =
  "an op type that `domain/roster-preset` (and for `AddCharacterToChatOp` `domain/rpg`) is injected with names it in its signature, so it stays in `@orb/contracts` rather than a domain `contract/params.ts`";
const FORENSIC_AUDIT =
  "docs/law/Tier-1-DB.md: the audit log is a database-only forensic record; the app writes it and an operator reads it with database tools on a copy of the file";
const CARD_ROUND_TRIP =
  "docs/law/Spine-Config-and-Serialization.md: a card round-trips import to export unchanged, so the V3 media manifest is parsed and carried on `residualData` for export to re-emit, and no consumer reads it by key";
const PLUGIN_RAW_METADATA = "owner ruling 2026-11-27: the plugin provider's raw metadata stays";
const STATED_REASON = "D107: a declared field is wired or cites its reason, and this one is where its registry row states that reason";
const CONTENT_CLASS_PAIR =
  ".claude/rules/chat.md: the content-class policy table and its dispatch in spanToWirePart are edited together, and `wire` is the table's side of that pair";
const BUG_BUNDLE = "owner ruling 2026-11-21: a field picked by name into the bug-report bundle counts as read, and the bundle builder spells this one";
const LOG_FIELD = "owner ruling 2026-11-21: a field picked by name into a log line or a trace counts as read, and the log or trace record spells this one";
const DEBUG_ROUTE = "owner ruling 2026-11-21: a field picked by name into a debug route counts as read, and the route's projection spells this one";
const DEV_TOOLING =
  "owner ruling 2026-11-22: a dev-bridge member the tooling reads by name counts as used, and a script under tooling/src/snap/ or tooling/src/floor/ reads this one";
const OUTSIDE_INPUT =
  "owner ruling 2026-11-21: a key an outside input fills, such as a card file, a model's structured output or a row an earlier release stored, stays in the schema that validates it";
const ST_RECEIVER =
  "owner ruling 2026-11-08: a sent field is read where its receiver reads it, and SillyTavern reads this member of the file the SillyTavern export writes";
const STACK_TOOLING = "owner ruling 2026-11-22: the stack tooling reads the health answer's harness flag by name to refuse adopting a harness stack";
const TABLE_SCOPING_CHECK =
  "docs/law/Spine-Identity-and-Auth.md: TABLE_SCOPING is the check of which tables may stamp an owner, and tsc reads every registry row through this row type";
const CEL_ENV = "the CEL environment an automation rule's expression reads by name: the rules users write are its readers, as the shipped presets show";

export const DELIBERATE: readonly DeliberateEntry[] = [
  { directory: "packages/contracts/src/plugin/", reason: PUBLISHED_API },
  { directory: "packages/plugin-sdk/", reason: PUBLISHED_API },
  { file: "packages/db/src/schema/audit.ts", home: "auditLogs", member: null, reason: FORENSIC_AUDIT },
  { file: "packages/contracts/src/character/index.ts", home: "characterCardDataFields", member: "assets", reason: CARD_ROUND_TRIP },
  { file: "packages/contracts/src/chat/messages.ts", home: "pluginProviderMetadataSchema", member: "raw", reason: PLUGIN_RAW_METADATA },
  { file: "packages/contracts/src/automation/index.ts", home: "triggerFactPayloadSchema", member: null, reason: PUBLISHED_API },
  { file: "packages/contracts/src/automation/index.ts", home: "ListRulesParams", member: null, reason: `ListRulesOp is ${ROSTER_PRESET_OPS}` },
  { file: "packages/contracts/src/automation/index.ts", home: "DeleteRuleParams", member: null, reason: `DeleteRuleOp is ${ROSTER_PRESET_OPS}` },
  { file: "packages/contracts/src/chat/seat-ops.ts", home: "AddCharacterToChatParams", member: null, reason: `AddCharacterToChatOp is ${ROSTER_PRESET_OPS}` },
  {
    file: "packages/contracts/src/chat/owner-ops.ts",
    home: "ChatScopedParams",
    member: null,
    reason: `the base of SetGroupConfigParams, AddCharacterToChatParams and SetSeatKnobsParams, whose ops are ${ROSTER_PRESET_OPS}`,
  },
  { file: "packages/contracts/src/identity/index.ts", home: "AdminUserView", member: "kind", reason: DORMANT_AGENTS },
  { file: "packages/contracts/src/identity/index.ts", home: "AdminUserView", member: "ownerHandle", reason: DORMANT_AGENTS },
  { file: "packages/contracts/src/assets/index.ts", home: "AssetListItem", member: "kinds", reason: KIND_PER_USE },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "ThemeFallbackRing", member: null, reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "MotionSnapshot", member: "worstBlocking", reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "MotionSnapshot", member: "worstShift", reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "MotionFlagRecord", member: "at", reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "MotionFlagRecord", member: "overBudget", reason: AGENT_READ },
  { file: "packages/ui/src/lib/css-merge-contract.ts", home: "CssMergeReceipt", member: "input", reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "isReady", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "themeFallbacks", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "resetFlags", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "pluginLog", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "pluginUi", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "automationFires", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "durableLocalUserId", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "rpg", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "seed", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "capabilities", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "rings", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-handles.ts", home: "OrbNavHandle", member: "corpusMode", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-handles.ts", home: "OrbNavHandle", member: "closeModal", reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-handles.ts", home: "OrbSeedHandle", member: null, reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-bridge-handles.ts", home: "SEED_PROFILES", member: null, reason: AGENT_CALLED },
  { file: "packages/client/src/lib/agent-plugin-bridge.ts", home: "OrbPluginLogLine", member: null, reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-plugin-bridge.ts", home: "OrbPluginPublication", member: null, reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-plugin-bridge.ts", home: "OrbPluginUiHost", member: null, reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-plugin-bridge.ts", home: "OrbPluginUiSurface", member: null, reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-plugin-bridge.ts", home: "OrbPluginUiCommand", member: null, reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-plugin-bridge.ts", home: "OrbPluginUiEntry", member: null, reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-plugin-bridge.ts", home: "OrbPluginUiSnapshot", member: null, reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "AppearanceMatrixBridgeContract", member: null, reason: AGENT_PROJECTION },
  { file: "packages/kit/src/appearance-manifest/index.ts", home: "AppearanceMessageRegistryReceipt", member: null, reason: AGENT_PROJECTION },
  { file: "packages/client/src/lib/agent-bridge-handles.ts", home: "QuerySummary", member: null, reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-bridge-handles.ts", home: "OrbNavCapabilities", member: null, reason: AGENT_PROJECTION },
  { file: "packages/client/src/lib/agent-bridge-handles.ts", home: "OrbRpgSnapshot", member: null, reason: AGENT_READ },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbRingMetadata", member: null, reason: AGENT_READ },
  { file: "packages/db/src/schema/plugin.ts", home: "pluginKv", member: "pluginId", reason: RAW_KV_INSERT },
  { file: "packages/db/src/schema/plugin.ts", home: "pluginKv", member: "ownerId", reason: RAW_KV_INSERT },
  { file: "packages/db/src/schema/plugin.ts", home: "pluginKv", member: "key", reason: RAW_KV_INSERT },
  { file: "packages/server/src/entry/compose/services.ts", home: "ServicesResult", member: "settleBackground", reason: SETTLE_SIGNAL },
  { file: "packages/server/src/domain/share/contract/composition.ts", home: "ShareGraph", member: "settle", reason: SETTLE_SIGNAL },
  { file: "packages/contracts/src/chat/content-classes.ts", home: "ContentClassPolicy", member: "wire", reason: CONTENT_CLASS_PAIR },
  { file: "packages/client/src/state/device-local-registry.ts", home: "DeviceLocalClassification", member: "why", reason: STATED_REASON },
  { file: "packages/client/src/state/config-section-partition.ts", home: "UnclaimedSettingsKey", member: "reason", reason: STATED_REASON },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "ConsoleErrorRecord", member: null, reason: DEV_TOOLING },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "LoafRecord", member: "scripts", reason: DEV_TOOLING },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "LoafScript", member: "invoker", reason: DEV_TOOLING },
  { file: "packages/client/src/lib/agent-bridge-contract.ts", home: "OrbDebugHandle", member: "perf", reason: BUG_BUNDLE },
  { file: "packages/client/src/lib/agent-bridge-summary.ts", home: "motionSummary", member: "cls", reason: DEV_TOOLING },
  { file: "packages/client/src/lib/agent-bridge-summary.ts", home: "motionSummary", member: "loafs", reason: DEV_TOOLING },
  { file: "packages/client/src/lib/agent-bridge-summary.ts", home: "motionSummary", member: "nonVirtualizedCls", reason: DEV_TOOLING },
  { file: "packages/client/src/lib/agent-bridge-summary.ts", home: "motionSummary", member: "observedCls", reason: BUG_BUNDLE },
  { file: "packages/client/src/lib/agent-bridge-summary.ts", home: "motionSummary", member: "worstBlocking", reason: BUG_BUNDLE },
  { file: "packages/client/src/lib/bug-report-bundle.ts", home: "BugReportClientBundle", member: null, reason: BUG_BUNDLE },
  { file: "packages/client/src/lib/bug-report-bundle.ts", home: "BugReportEnvironment", member: null, reason: BUG_BUNDLE },
  { file: "packages/client/src/lib/bug-report-bundle.ts", home: "BugReportRoute", member: null, reason: BUG_BUNDLE },
  { file: "packages/client/src/lib/bug-report-public.ts", home: "PublicBugReportBundle", member: null, reason: BUG_BUNDLE },
  { file: "packages/client/src/lib/bug-report-public.ts", home: "PublicBugReportBundle", member: "browserErrors", reason: BUG_BUNDLE },
  { file: "packages/client/src/lib/plugin-ui-guest-protocol.ts", home: "UiGuestEventMessage", member: "event", reason: PUBLISHED_API },
  { file: "packages/client/src/lib/safe-error-ring.ts", home: "SafeErrorRecord", member: "section", reason: BUG_BUNDLE },
  { file: "packages/contracts/src/automation/index.ts", home: "AutomationCelEnv", member: null, reason: CEL_ENV },
  { file: "packages/contracts/src/character/index.ts", home: "characterCardDataFields", member: null, reason: OUTSIDE_INPUT },
  { file: "packages/contracts/src/character/index.ts", home: "characterCardV3Fields", member: "data", reason: ST_RECEIVER },
  { file: "packages/contracts/src/character/index.ts", home: "characterCardV3Fields", member: "spec_version", reason: ST_RECEIVER },
  { file: "packages/contracts/src/chat/content-blocks.ts", home: "messageContentBlockSchema", member: "css", reason: OUTSIDE_INPUT },
  { file: "packages/contracts/src/chat/messages.ts", home: "VariableWriteResult", member: null, reason: PUBLISHED_API },
  { file: "packages/contracts/src/debug/index.ts", home: "wireCaptureSchema", member: null, reason: DEBUG_ROUTE },
  { file: "packages/contracts/src/diagnostics/health.ts", home: "healthResponseSchema", member: "harness", reason: STACK_TOOLING },
  { file: "packages/contracts/src/embeddings/accounting.ts", home: "embeddingBatchObservationSchema", member: "tokenDetails", reason: LOG_FIELD },
  { file: "packages/contracts/src/refinery/schema-forge.ts", home: "forgeDesignEnvelopeSchema", member: null, reason: OUTSIDE_INPUT },
  { file: "packages/contracts/src/refinery/schema-forge.ts", home: "forgeFieldRowSchema", member: null, reason: OUTSIDE_INPUT },
  { file: "packages/contracts/src/settings/index.ts", home: "GlobalSettingView", member: null, reason: DEBUG_ROUTE },
  { file: "packages/contracts/src/workloads/result.ts", home: "importTokenUsageBackfillResultSchema", member: null, reason: OUTSIDE_INPUT },
  { file: "packages/db/src/tenancy/index.ts", home: "RowFor", member: null, reason: TABLE_SCOPING_CHECK },
  { file: "packages/db/src/tenancy/index.ts", home: "ScopingRow", member: null, reason: TABLE_SCOPING_CHECK },
  { file: "packages/inference/src/backends/agent-sdk/session/frames.ts", home: "entryRow", member: "isMeta", reason: OUTSIDE_INPUT },
  { file: "packages/inference/src/contract/backend.ts", home: "WireCaptureSink", member: null, reason: DEBUG_ROUTE },
  { file: "packages/kit/src/bug-report/index.ts", home: "BugReportBuildIdentity", member: "statusHead", reason: BUG_BUNDLE },
  { file: "packages/kit/src/bug-report/index.ts", home: "BugReportRecord", member: null, reason: BUG_BUNDLE },
  { file: "packages/kit/src/evidence-window/index.ts", home: "EvidenceSourceMeta", member: null, reason: BUG_BUNDLE },
  { file: "packages/server/src/domain/export/verbs/export-st-profile.ts", home: "StSettings", member: "personaDescriptions", reason: ST_RECEIVER },
  { file: "packages/server/src/domain/export/verbs/export-st-profile.ts", home: "StTag", member: null, reason: ST_RECEIVER },
  { file: "packages/server/src/domain/plugin/contract/ops.ts", home: "PluginHostOps", member: null, reason: PUBLISHED_API },
  { file: "packages/server/src/domain/plugin/persistence/storage.ts", home: "buildPluginStorage", member: null, reason: PUBLISHED_API },
  { file: "packages/server/src/domain/plugin/substrate/bridge.ts", home: "buildPluginBridge", member: null, reason: PUBLISHED_API },
  { file: "packages/server/src/entry/compose/automation-plugin.ts", home: "AutomationPluginComposeDeps", member: "ingestCharacterCard", reason: PUBLISHED_API },
  {
    file: "packages/server/src/entry/compose/automation-plugin.ts",
    home: "AutomationPluginComposeDeps",
    member: "ingestCharacterAsset",
    reason: PUBLISHED_API,
  },
  { file: "packages/server/src/foundation/observability/contract/logging.ts", home: "RequestRecord", member: null, reason: LOG_FIELD },
  { file: "packages/server/src/foundation/observability/contract/tracing.ts", home: "RequestTraceTotals", member: null, reason: LOG_FIELD },
  { file: "packages/server/src/infra/plugin-host/contract/net-egress.ts", home: "PluginNetEgress", member: "fetchAsset", reason: PUBLISHED_API },
  { file: "packages/server/src/primitives/serde/chat/index.ts", home: "extraTypeFor", member: "type", reason: ST_RECEIVER },
];

/** The list's own module, repository-relative. Its entries name files of the tree that holds it, so a scan judges them
 *  stale only in a root that holds this module. */
export const DELIBERATE_MODULE = relative(join(import.meta.dirname, "../../.."), import.meta.filename);

/** Whether `root` is the tree the deliberate list describes: it holds the list's own module. */
export const describesTree = (root: string): boolean => existsSync(join(root, DELIBERATE_MODULE));

/** The path an entry names: its directory or its file. */
export const deliberatePath = (entry: DeliberateEntry): string => ("directory" in entry ? entry.directory : entry.file);

/** The label an entry is reported under: its directory, or its file, home and member (`*` for every member). */
export const deliberateLabel = (entry: DeliberateEntry): string =>
  "directory" in entry ? entry.directory : `${entry.file}:${entry.home}.${entry.member ?? ANY_MEMBER}`;
const ANY_MEMBER = "*";

// Whether a file entry excuses `member` of `home`. A scan names a nested object's member under the dotted path of
// its home (`Handle.perf` for `Handle`'s `perf` object), so an entry also covers every home below the object it names.
function covers(entry: Extract<DeliberateEntry, { readonly file: string }>, home: string, member: string): boolean {
  const named = entry.member === null ? entry.home : `${entry.home}.${entry.member}`;
  return (home === entry.home && (entry.member === null || entry.member === member)) || home === named || home.startsWith(`${named}.`);
}

// The entry that excuses `member` of `home` in `file`, if any.
function deliberateEntry(entries: readonly DeliberateEntry[], file: string, home: string, member: string): DeliberateEntry | null {
  return entries.find((entry) => ("directory" in entry ? file.startsWith(entry.directory) : entry.file === file && covers(entry, home, member))) ?? null;
}

/** A file, home and member the deliberate list is asked about. */
export interface DeliberateSide {
  readonly file: string;
  readonly home: string;
  readonly member: string;
}

/** Split findings into the unwired and the ones the deliberate list excuses, each of those with its reason. A finding
 *  that stands for several declarations, as a restated pair does, names each through `sides`; any excused side
 *  excuses it. */
export function sortDeliberate<Finding extends DeliberateSide>(
  findings: readonly Finding[],
  entries: readonly DeliberateEntry[],
  sides: (finding: Finding) => readonly DeliberateSide[] = (finding) => [finding],
): { readonly unwired: readonly Finding[]; readonly deliberate: readonly (Finding & DeliberateMark)[] } {
  const unwired: Finding[] = [];
  const deliberate: (Finding & DeliberateMark)[] = [];
  for (const finding of findings) {
    const entry = sides(finding)
      .map((side) => deliberateEntry(entries, side.file, side.home, side.member))
      .find((found) => found !== null);
    if (entry === undefined) {
      unwired.push(finding);
    } else {
      deliberate.push({ ...finding, reason: entry.reason, entry: deliberateLabel(entry) });
    }
  }
  return { unwired, deliberate };
}

/** What a deliberate row carries: the excusing entry's reason, and its label, which the excused-nothing check reads. */
export interface DeliberateMark {
  readonly reason: string;
  readonly entry: string;
}

const STALE_KINDS = ["file-gone", "home-gone", "member-gone", "excuses-nothing"] as const;
/** `file-gone`: no file at the entry's path, or a directory that holds none. `home-gone`: the file declares no top-level
 *  binding of the home's name. `member-gone`: the home's own declaration names no such member. `excuses-nothing`: no
 *  consuming scan's report applied the entry. */
type StaleDeliberateKind = (typeof STALE_KINDS)[number];

/** A deliberate entry the list must drop or repoint. */
export interface StaleDeliberate {
  readonly entry: string;
  readonly stale: StaleDeliberateKind;
}

const holdsFile = (path: string): boolean =>
  existsSync(path) && statSync(path).isDirectory() && readdirSync(path, { recursive: true, withFileTypes: true }).some((item) => item.isFile());

// The top-level declarations of a file under a name, as written: an interface, type, class, function, enum or variable.
function declarationsNamed(source: SourceFile, name: string): readonly Node[] {
  return source.statements.flatMap((statement): Node[] => {
    if (isVariableStatement(statement)) {
      return statement.declarationList.declarations.filter((declaration) => isIdentifier(declaration.name) && declaration.name.text === name);
    }
    const named =
      isInterfaceDeclaration(statement) ||
      isTypeAliasDeclaration(statement) ||
      isClassDeclaration(statement) ||
      isFunctionDeclaration(statement) ||
      isEnumDeclaration(statement);
    return named && statement.name?.text === name ? [statement] : [];
  });
}

// The member names a home's own declaration spells, or null when its members come from a type it only refers to (an
// alias of `Omit<…>`, a function's return): those the checker would have to read, so no member is judged gone.
function spelledMembers(declaration: Node): ReadonlySet<string> | null {
  const names = new Set<string>();
  const keyOf = (member: Declaration): void => {
    const name = getNameOfDeclaration(member);
    if (name !== undefined && (isIdentifier(name) || isStringLiteral(name) || isPrivateIdentifier(name))) {
      names.add(name.text);
    }
  };
  // True when this node or one below it spells a member list.
  const visit = (node: Node): boolean => {
    let readable = false;
    if (isTypeLiteralNode(node) || isInterfaceDeclaration(node) || isClassDeclaration(node) || isEnumDeclaration(node)) {
      readable = true;
      for (const member of node.members) {
        keyOf(member);
      }
    } else if (isObjectLiteralExpression(node)) {
      readable = true;
      for (const property of node.properties) {
        keyOf(property);
      }
    }
    if (!isTypeReferenceNode(node)) {
      // Block body: a truthy callback result stops forEachChild.
      node.forEachChild((child) => {
        readable = visit(child) || readable;
      });
    }
    return readable;
  };
  return visit(declaration) ? names : null;
}

// Each listed home's declarations in one parsed file, as the member names each spells (null where it spells none).
type HomeMembers = ReadonlyMap<string, readonly (ReadonlySet<string> | null)[]>;

/** The entries whose file, home or member the tree at `root` no longer declares. Every listed file is parsed alone
 *  through the TypeScript 7 compiler in one batch. */
export function staleDeliberate(root: string, entries: readonly DeliberateEntry[]): readonly StaleDeliberate[] {
  const files = entries.flatMap((entry) => ("directory" in entry ? [] : [entry.file]));
  // Each parse answers for every listed home name: the read runs before its lease ends, without the file's name.
  const homes = new Set(entries.flatMap((entry) => ("directory" in entry ? [] : [entry.home])));
  const texts = new Map(files.flatMap((file) => (existsSync(join(root, file)) ? [[file, readFileSync(join(root, file), "utf8")] as const] : [])));
  const parsed: ReadonlyMap<string, HomeMembers> =
    texts.size === 0
      ? new Map()
      : NativeWorld.readTexts(root, texts, (source) => new Map([...homes].map((home) => [home, declarationsNamed(source, home).map(spelledMembers)] as const)));
  return entries.flatMap((entry): StaleDeliberate[] => {
    const label = deliberateLabel(entry);
    if ("directory" in entry) {
      return holdsFile(join(root, entry.directory)) ? [] : [{ entry: label, stale: "file-gone" }];
    }
    const declared = parsed.get(entry.file);
    if (declared === undefined) {
      return [{ entry: label, stale: "file-gone" }];
    }
    const spelled = declared.get(entry.home) ?? [];
    if (spelled.length === 0) {
      return [{ entry: label, stale: "home-gone" }];
    }
    const { member } = entry;
    const gone = member !== null && spelled.every((names) => names !== null && !names.has(member));
    return gone ? [{ entry: label, stale: "member-gone" }] : [];
  });
}

/** What a consuming scan records beside its report: the tree it read and the deliberate entries it applied. */
export interface DeliberateRun {
  readonly root: string;
  readonly head: string;
  readonly applied: readonly string[];
}

/** A consumer's report as the excused-nothing check reads it: its path, and its run block, or null for none. */
export interface ConsumerReport {
  readonly path: string;
  readonly run: DeliberateRun | null;
}

// Prose no scan reads: a commit that changes only these leaves every report's findings as they were.
const PROSE_DIRECTORY = "docs/";
const PROSE_EXTENSION = ".md";

// Whether every file that differs between two commits is prose; false when either commit is unknown to the root.
function onlyProseBetween(root: string, from: string, to: string): boolean {
  const diff = runGit(root, ["diff", "--name-only", "--no-renames", from, to]);
  return diff.status === 0 && diff.stdout.split("\n").every((file) => file === "" || file.startsWith(PROSE_DIRECTORY) || file.endsWith(PROSE_EXTENSION));
}

const SKIP_REASONS = ["no-run", "other-root", "head-moved"] as const;
/** Why a consumer report is not judged. `no-run`: the report is missing or carries no run block. `other-root`: another
 *  root wrote it. `head-moved`: its HEAD differs from the current one by more than prose. */
type SkipReason = (typeof SKIP_REASONS)[number];

/** A consumer report the excused-nothing check did not judge, and why. */
export interface SkippedReport {
  readonly path: string;
  readonly why: SkipReason;
}

/** Judge the reports that qualify. With every report judged, an entry none applied is stale; with any skipped, it is
 *  `unjudged` instead, and `skipped` names each report left out. */
export function excusedNothing(
  entries: readonly DeliberateEntry[],
  reports: readonly ConsumerReport[],
  current: { readonly root: string; readonly head: string },
): { readonly stale: readonly StaleDeliberate[]; readonly unjudged: readonly string[]; readonly skipped: readonly SkippedReport[] } {
  const skipOf = (run: DeliberateRun | null): SkipReason | null => {
    if (run === null) {
      return "no-run";
    }
    if (run.root !== current.root) {
      return "other-root";
    }
    return run.head === current.head || onlyProseBetween(current.root, run.head, current.head) ? null : "head-moved";
  };
  const skipped: SkippedReport[] = [];
  const applied = new Set<string>();
  for (const { path, run } of reports) {
    const why = skipOf(run);
    if (why === null) {
      for (const entry of run?.applied ?? []) {
        applied.add(entry);
      }
    } else {
      skipped.push({ path, why });
    }
  }
  const idle = entries.map(deliberateLabel).filter((entry) => !applied.has(entry));
  return skipped.length === 0
    ? { stale: idle.map((entry) => ({ entry, stale: "excuses-nothing" })), unjudged: [], skipped }
    : { stale: [], unjudged: idle, skipped };
}

/** {@link sortDeliberate}, then the judged list over what it leaves: every bucket a report without rulings of its own
 *  writes. */
export function sortRows<Finding extends DeliberateSide & { readonly key: string }>(
  findings: readonly Finding[],
  options: { readonly root: string; readonly deliberate: readonly DeliberateEntry[]; readonly judged?: readonly JudgedEntry[] | undefined },
): JudgedSplit<Finding> & { readonly deliberate: readonly (Finding & DeliberateMark)[] } {
  const { unwired, deliberate } = sortDeliberate(findings, options.deliberate);
  return { ...sortJudged(unwired, options), deliberate };
}
