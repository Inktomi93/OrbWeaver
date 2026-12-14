// Renames one declared identifier at the sites `pnpm unwired graph-sites` plans for it. The checker finds the sites,
// through barrels, aliases, destructures and rebound locals; this transform keys the name nodes it reaches the way the
// checker keys them (`SiteKeys` in ../../lib/site-key.ts) and renames only a node whose key the plan names.
//
// - The plan is the graph-sites report over one symbol target, `<path>#<Name>`. A report whose control is not
//   `declaration-found`, or that leaves a reference unplaced, is refused.
// - A planned site spells the target's name when its group is `own` or the target's name; any other group names the
//   alias or local that found it, such as `produceCredential` in `import { name as produceCredential }`, and the site
//   spells that name. The transform keys those too, since the checker's ordinals count them, and never renames them.
// - A node spelled as the target that another binding claims is never keyed, so the ordinals count the target's sites
//   as the checker counts them: a name a nearer local binds, unless that local destructures a dynamic import; another
//   declaration of the name; a member read off anything but a namespace import or a dynamic import's pattern key.
// - `{ name }` in an object literal keeps its key, `{ name: next }`; in a pattern it binds the import's name, so the
//   pattern and its uses, which the plan lists as rebound sites, take the new name together.
// - A `doc` site sits in a comment's text, which the grammar does not parse; `rename-in-comments` rewrites it.

import type { Codemod, Edit, GetSelector, SgNode, SgRoot } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { OWN_GROUP, TARGET_JOIN } from "../../../floor/shared-facts/site-keys.ts";
import { dynamicSpecifier, importBinding } from "../../lib/binding.ts";
import type { PlanReader } from "../../lib/plan.ts";
import { memberAt, optionalField, PlanError, planField, planList, planNumber, planObject, planString, readPlan } from "../../lib/plan.ts";
import { nearestBinder } from "../../lib/scope.ts";
import { declarationAt, referenceKind, SiteKeys } from "../../lib/site-key.ts";

/** The config file in the target directory: the report path and the new name. */
export const DEFAULT_CONFIG_FILE = "codemod-rename.json";
const DECLARATION_FOUND = "declaration-found";
const DOC_KIND = "doc";
const NAMESPACE_IMPORT = "*";

// Every node kind that spells a name a rename may reach.
const NAME_KINDS = ["identifier", "type_identifier", "property_identifier", "shorthand_property_identifier", "shorthand_property_identifier_pattern"] as const;

/** What a rename reads: the target's declaring file and name, the sites it plans by file, and the new name. */
export interface RenamePlan {
  readonly file: string;
  readonly from: string;
  readonly to: string;
  /** Every planned site but a `doc` one, by file: its key and the name it spells. Plain records, so a workflow step can hand the plan on. */
  readonly sites: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** The planned `doc` sites, which `rename-in-comments` rewrites. */
  readonly docs: readonly string[];
}

interface ReportSite {
  readonly key: string;
  readonly path: string;
  readonly kind: string;
  readonly group: string;
}

const readSite: PlanReader<ReportSite> = (value, at) => {
  const site = planObject(value, at);
  return {
    key: planField(site, at, "key", planString),
    path: planField(site, at, "path", planString),
    kind: planField(site, at, "kind", planString),
    group: optionalField(site, at, "group", planString) ?? OWN_GROUP,
  };
};

const unplacedCount: PlanReader<number> = (value, at) => {
  const counts = planObject(value, at);
  return Object.keys(counts).reduce((total, reason) => total + planField(counts, at, reason, planNumber), 0);
};

// The one target of a graph-sites report: what it asked and the sites it planned.
const readTarget: PlanReader<{ readonly asked: string; readonly sites: readonly ReportSite[] }> = (value, at) => {
  const targets = planField(planObject(value, at), at, "targets", planList(planObject));
  const [target] = targets;
  const where = memberAt(at, "targets");
  if (target === undefined || targets.length > 1) {
    throw new PlanError(where, `one target: a rename renames one declaration, and this report asks ${String(targets.length)}`);
  }
  const control = planField(target, where, "control", planString);
  if (control !== DECLARATION_FOUND) {
    throw new PlanError(memberAt(where, "control"), `${DECLARATION_FOUND}: the report's control is ${control}, so it has no verdict`);
  }
  const unplaced = planField(target, where, "unplaced", unplacedCount);
  if (unplaced > 0) {
    throw new PlanError(memberAt(where, "unplaced"), `0: ${String(unplaced)} reference(s) the checker could not place would keep the old name`);
  }
  return { asked: planField(target, where, "asked", planString), sites: planField(target, where, "sites", planList(readSite)) };
};

/** The rename a config and the graph-sites report it names plan. */
export function readRename(params: Readonly<Record<string, string>> | undefined): RenamePlan {
  const config = readPlan(params?.["config"] ?? DEFAULT_CONFIG_FILE, (value, at) => {
    const record = planObject(value, at);
    return { report: planField(record, at, "sites", planString), to: planField(record, at, "to", planString) };
  });
  const { asked, sites } = readPlan(config.report, readTarget);
  const split = asked.indexOf(TARGET_JOIN);
  const from = asked.slice(split + 1);
  if (split <= 0 || from.includes(".")) {
    throw new PlanError(config.report, `a top-level declaration as <path>${TARGET_JOIN}<Name>, not ${asked}`);
  }
  const byFile: Record<string, Record<string, string>> = {};
  for (const site of sites.filter(({ kind }) => kind !== DOC_KIND)) {
    byFile[site.path] = { ...byFile[site.path], [site.key]: site.group === OWN_GROUP ? from : site.group };
  }
  const docs = sites.filter(({ kind }) => kind === DOC_KIND).map(({ key }) => key);
  return { file: asked.slice(0, split), from, to: config.to, sites: byFile, docs };
}

// Every name node spelled as one of `names`; `$` is the one regex character a name may hold.
const spelledAs = (names: ReadonlySet<string>): { readonly rule: object } => ({
  rule: { any: NAME_KINDS.map((kind) => ({ kind, regex: `^(?:${[...names].map((name) => name.replaceAll("$", "\\$")).join("|")})$` })) },
});

/** Every name node spelled as the target or a name a planned site spells; the plan decides which ones change. */
export const getSelector: GetSelector<TS> = (options) => {
  const plan = readRename(options.params);
  return spelledAs(new Set([plan.from, ...Object.values(plan.sites).flatMap((keys) => Object.values(keys))]));
};

// Whether a node sits in a dynamic import's destructure: `const { name } = await import("x")` or `{ name: local }`.
function destructuresImport(node: SgNode<TS>): boolean {
  const pattern = node.parent();
  const inPattern = node.kind() === "shorthand_property_identifier_pattern" || (pattern?.kind() === "pair_pattern" && pattern.field("key")?.id() === node.id());
  const value = node
    .ancestors()
    .find((ancestor) => ancestor.kind() === "variable_declarator")
    ?.field("value");
  return inPattern && value !== null && value !== undefined && dynamicSpecifier(value) !== undefined;
}

// Whether a node spelled as the target may be one of its sites: no other binding claims it.
function claimsTarget(node: SgNode<TS>, plan: RenamePlan, own: SgNode<TS> | null): boolean {
  const isOwn = (binding: SgNode<TS>): boolean => own !== null && binding.range().start.index === own.range().start.index;
  if (node.kind() === "property_identifier") {
    const object = node.parent()?.kind() === "member_expression" ? node.parent()?.field("object") : null;
    const namespace = object?.kind() === "identifier" && importBinding(node.getRoot().root(), object.text())?.name === NAMESPACE_IMPORT;
    return namespace || destructuresImport(node);
  }
  if (referenceKind(node) === "declaration") {
    return isOwn(node) || destructuresImport(node);
  }
  const binder = nearestBinder(node, [plan.from]);
  if (binder === undefined || binder.kind === "import") {
    return true;
  }
  return isOwn(binder.node) || destructuresImport(binder.node);
}

/** The planned sites of one file the transform reaches, by key, and the edits that rename the ones spelled as the target. */
export function renameEdits(root: SgRoot<TS>, plan: RenamePlan): { readonly reached: readonly string[]; readonly edits: readonly Edit[] } {
  const path = root.relativeFilename();
  const planned: Readonly<Record<string, string>> | undefined = plan.sites[path];
  if (planned === undefined) {
    return { reached: [], edits: [] };
  }
  const top = root.root();
  const own = path === plan.file ? (declarationAt(top, plan.from)?.field("name") ?? null) : null;
  const keys = new SiteKeys(path);
  const reached = top
    .findAll(spelledAs(new Set([plan.from, ...Object.values(planned)])))
    .filter((node) => node.text() !== plan.from || claimsTarget(node, plan, own))
    .map((node) => ({ node, key: keys.keyOf(node) }))
    .filter(({ node, key }) => planned[key] === node.text());
  return {
    reached: reached.map(({ key }) => key),
    edits: reached
      .filter(({ node }) => node.text() === plan.from)
      .map(({ node }) => node.replace(node.kind() === "shorthand_property_identifier" ? `${plan.from}: ${plan.to}` : plan.to)),
  };
}

const codemod: Codemod<TS> = (root, options) => {
  const { edits } = renameEdits(root, readRename(options.params));
  return Promise.resolve(edits.length === 0 ? null : root.root().commitEdits([...edits]));
};

export default codemod;
