// Rewrites a plan-listed input type argument of `createEntityMutation<…>`, named or an inline literal, to `inferInput<Trpc["a"]["b"]>`,
// taking the procedure from its `options: (trpc) => trpc.a.b.mutationOptions()` call. Mode `assert` instead appends
// one type-level check per site, so a typecheck proves the derived type is not wider than the type it replaces: a
// lost brand or a widened union fails there, and would pass every caller. Rewrite touches only a site whose `proved` names its procedure.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { join } from "path";
import type { PlanReader } from "../../lib/plan.ts";
import { memberAt, optionalField, PlanError, planField, planList, planObject, planString, planText, readPlan } from "../../lib/plan.ts";

const DEFAULT_PLAN_FILE = "codemod-vars-to-infer-input.json";
// Marks the lines `assert` mode appends; `rewrite` mode removes them again with the rewrite.
const ASSERT_MARKER = "// vars-to-infer-input:assert";
const INFER_INPUT = { name: "inferInput", module: "@trpc/tanstack-react-query" } as const;
const TRPC = { name: "Trpc", module: "#data" } as const;
const NEWLINE = 0x0a;
// `trpc`, the router key, the procedure key.
const PROCEDURE_PATH_LENGTH = 3;

interface Plan {
  /** Sites to judge, as `file` (relative to the target) and `type`. `proved` names the procedure whose `assert` typecheck passed. */
  readonly sites: readonly { readonly file: string; readonly type: string; readonly proved: string | null }[];
  /** Named types that must stay, each with the reason the router input is not the same type. */
  readonly skip: readonly { readonly type: string; readonly reason: string }[];
}

interface Import {
  readonly name: string;
  readonly module: string;
}

interface Site {
  readonly typeArgument: SgNode<TS>;
  readonly procedure: string;
}

const FACTORY_CALL: RuleConfig<TS> = { rule: { kind: "call_expression", has: { field: "function", kind: "identifier", regex: "^createEntityMutation$" } } };

/** Only files that call the factory can change. */
export const getSelector: GetSelector<TS> = () => FACTORY_CALL;

// A site's `proved` is the procedure an `assert` typecheck passed, or null (or absent) before it has.
const planProved: PlanReader<string | null> = (value, at) => (value === null ? null : planString(value, at));

const readSite: PlanReader<Plan["sites"][number]> = (value, at) => {
  const site = planObject(value, at);
  return {
    file: planField(site, at, "file", planString),
    type: planField(site, at, "type", planString),
    proved: optionalField(site, at, "proved", planProved) ?? null,
  };
};

const readSkip: PlanReader<Plan["skip"][number]> = (value, at) => {
  const entry = planObject(value, at);
  return { type: planField(entry, at, "type", planString), reason: planField(entry, at, "reason", planText) };
};

const readSitesAndSkips: PlanReader<Plan> = (value, at) => {
  const plan = planObject(value, at);
  const sites = planField(plan, at, "sites", planList(readSite));
  const skip = planField(plan, at, "skip", planList(readSkip));
  const skipped = new Set(skip.map((entry) => entry.type));
  for (const [index, site] of sites.entries()) {
    if (skipped.has(site.type)) {
      throw new PlanError(
        `${memberAt(at, "sites")}[${String(index)}].type`,
        `a type the skip list does not hold (${site.type} is both a site and on the skip list)`,
      );
    }
  }
  return { sites, skip };
};

// A field the node's kind may not have (an identifier callee has no `property`), so the result is nullable.
function fieldOf(node: SgNode<TS> | null | undefined, name: string): SgNode<TS> | null | undefined {
  return node?.field(name);
}

/** `trpc.a.b` from `(trpc) => trpc.a.b.mutationOptions()`, as `Trpc["a"]["b"]`; null for any other `options` shape. */
function procedureOf(call: SgNode<TS>): string | null {
  const config = call.field("arguments")?.child(1);
  if (config?.kind() !== "object") {
    return null;
  }
  const options = config.findAll({ rule: { kind: "pair" } }).find((pair) => pair.field("key")?.text() === "options");
  const body = fieldOf(fieldOf(options, "value"), "body");
  if (body?.kind() !== "call_expression") {
    return null;
  }
  const method = fieldOf(body, "function");
  const path = fieldOf(method, "object");
  if (fieldOf(method, "property")?.text() !== "mutationOptions" || path?.kind() !== "member_expression") {
    return null;
  }
  const segments = path.text().split(".");
  return segments.length === PROCEDURE_PATH_LENGTH && segments[0] === "trpc" ? `Trpc["${segments[1]}"]["${segments[2]}"]` : null;
}

// The first type argument of each factory call whose named type the plan lists for this file.
function plannedSites(rootNode: SgNode<TS>, types: ReadonlySet<string>): readonly Site[] {
  const sites: Site[] = [];
  for (const call of rootNode.findAll(FACTORY_CALL)) {
    const first = call
      .field("type_arguments")
      ?.children()
      .find((child) => child.isNamed());
    const procedure = procedureOf(call);
    if ((first?.kind() === "type_identifier" || first?.kind() === "object_type") && procedure !== null && types.has(first.text())) {
      sites.push({ typeArgument: first, procedure });
    }
  }
  return sites;
}

// Any module counts: the file may import the binding through a relative door (a sibling `trpc` module) rather than `#data`.
function hasImport(rootNode: SgNode<TS>, wanted: Import): boolean {
  return rootNode.findAll({ rule: { kind: "import_specifier" } }).some((specifier) => specifier.field("name")?.text() === wanted.name);
}

// A declaration only the replaced type argument used goes with it; one with a comment above it stays for a hand call.
// References at or after `limit` are the assertion lines this same pass deletes.
function unusedDeclaration(
  rootNode: SgNode<TS>,
  name: string,
  bytes: Uint8Array,
  scope: { readonly replaced: ReadonlySet<number>; readonly limit: number },
): Edit | null {
  const { replaced, limit } = scope;
  const references = rootNode.findAll({ rule: { kind: "type_identifier", regex: `^${name}$` } }).filter((reference) => reference.range().start.index < limit);
  const declaration = references.find((reference) => {
    const parent = reference.parent();
    return (parent?.kind() === "type_alias_declaration" || parent?.kind() === "interface_declaration") && parent.field("name")?.id() === reference.id();
  });
  const declarationNode = declaration?.parent();
  if (declaration === undefined || declarationNode === null || declarationNode === undefined) {
    return null;
  }
  // An exported declaration may have importers this file cannot see.
  const stillUsed = references.some((reference) => reference.id() !== declaration.id() && !replaced.has(reference.id()));
  if (stillUsed || declarationNode.parent()?.kind() === "export_statement" || declarationNode.prev()?.kind() === "comment") {
    return null;
  }
  const { start, end } = declarationNode.range();
  // The declaration's line and the blank line after it, so no double blank line is left behind.
  const afterLine = bytes[end.index] === NEWLINE ? end.index + 1 : end.index;
  return { startPos: start.index, endPos: bytes[afterLine] === NEWLINE ? afterLine + 1 : afterLine, insertedText: "" };
}

const derived = (site: Site): string => `import("${INFER_INPUT.module}").inferInput<import("${TRPC.module}").${site.procedure}>`;

function assertEdit(sites: readonly Site[], bytes: Uint8Array): Edit {
  const lines = sites.map(
    (site, index) =>
      // The `0 extends 1 & T` arm fails an `any`, which would otherwise pass as narrower than everything.
      `export const __varsNotWider${index}: 0 extends 1 & ${derived(site)} ? false : [${derived(site)}] extends [${site.typeArgument.text()}] ? true : false = true;`,
  );
  return { startPos: bytes.length, endPos: bytes.length, insertedText: `\n${ASSERT_MARKER}\n${lines.join("\n")}\n` };
}

function rewriteEdits(rootNode: SgNode<TS>, sites: readonly Site[], bytes: Uint8Array, limit: number): readonly Edit[] {
  const replaced = new Set(sites.map((site) => site.typeArgument.id()));
  const edits: Edit[] = sites.map((site) => site.typeArgument.replace(`inferInput<${site.procedure}>`));
  const named = sites.filter((site) => site.typeArgument.kind() === "type_identifier");
  for (const type of new Set(named.map((site) => site.typeArgument.text()))) {
    const removal = unusedDeclaration(rootNode, type, bytes, { replaced, limit });
    if (removal !== null) {
      edits.push(removal);
    }
  }
  const lastImport = rootNode.findAll({ rule: { kind: "import_statement" } }).at(-1);
  const at = lastImport === undefined ? 0 : lastImport.range().end.index;
  const missing = [INFER_INPUT, TRPC]
    .filter((needed) => !hasImport(rootNode, needed))
    .map((needed) => `import type { ${needed.name} } from "${needed.module}";`);
  if (missing.length > 0) {
    edits.push({ startPos: at, endPos: at, insertedText: `\n${missing.join("\n")}` });
  }
  return edits;
}

const codemod: Codemod<TS> = (root, options) => {
  const plan = readPlan(join(options.targetDir, options.params["plan"] ?? DEFAULT_PLAN_FILE), readSitesAndSkips);
  const file = root.relativeFilename();
  const listed = plan.sites.filter((site) => site.file === file);
  const types = new Set(listed.map((site) => site.type));
  // Per site, not per type text: two calls can share a literal and take different procedures.
  const isProved = ({ typeArgument, procedure }: Site): boolean => listed.some(({ type, proved }) => type === typeArgument.text() && proved === procedure);
  const rootNode = root.root();
  const bytes = new TextEncoder().encode(rootNode.text());
  const candidates = plannedSites(rootNode, types);
  if (options.params["mode"] === "assert") {
    return Promise.resolve(candidates.length === 0 ? null : rootNode.commitEdits([assertEdit(candidates, bytes)]));
  }
  const sites = candidates.filter(isProved);
  for (const site of candidates.filter((candidate) => !isProved(candidate))) {
    // biome-ignore lint/suspicious/noConsole: the sandbox's only output channel; a silent skip would read as a clean run.
    console.warn(`vars-to-infer-input: skipped ${file} ${site.typeArgument.text()}: not proved; run mode=assert and typecheck first`);
  }
  // The appended assertion lines sit at the end of the file, in a planned file or one whose site failed its check;
  // the rewrite takes them out in the same pass.
  const marker = rootNode.find({ rule: { kind: "comment", regex: `^${ASSERT_MARKER}$` } });
  const limit = marker === null ? bytes.length : marker.range().start.index;
  const cleanup: Edit[] = marker === null ? [] : [{ startPos: limit, endPos: bytes.length, insertedText: "" }];
  const edits = [...cleanup, ...(sites.length === 0 ? [] : rewriteEdits(rootNode, sites, bytes, limit))];
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
};

export default codemod;
