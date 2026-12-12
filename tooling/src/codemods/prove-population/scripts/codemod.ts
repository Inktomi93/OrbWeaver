// Makes a test check prove its population before it judges it: `expect(rows.every(p))` becomes
// `expect(nonEmpty(rows).every(p))`, `some(p)` held false proves its receiver the same way, and each `?.` on the
// spine of an `expect(...).not` subject or matcher argument
// becomes a `present(...)` narrowing, so a missing row throws instead of comparing `undefined`.
// A filtered list held empty (`expect(rows.filter(p)).toEqual([])`, `.toHaveLength(0)`, `.length).toBe(0)`) proves
// `rows` the same way. A source that is empty on purpose needs a positive control instead, so the `skips` param names
// a JSON array in the target directory of `<path>:<line>:<ordinal>` filter sites to leave for hand review; the ordinal
// counts filter sites on the `expect` line.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod:ast-grep";
import type TS from "codemod:ast-grep/langs/typescript";
import { useMetricAtom } from "codemod:metrics";
import { failStep } from "codemod:runtime";
import { readdirSync, readFileSync } from "fs";
import path, { join } from "path";

const DOOR = "@orb/testkit/iso";
const KIT_ROOT = "tests/support/";
const KIT_HOME = "tests/support/iso/non-empty.ts";
const NON_EMPTY = "nonEmpty";
const PRESENT = "present";

const EXPECT_CALL: RuleConfig<TS> = {
  rule: {
    kind: "call_expression",
    has: { field: "function", any: [{ kind: "identifier", regex: "^expect$" }, { pattern: "expect.soft" }] },
  },
};

export const getSelector: GetSelector<TS> = () => EXPECT_CALL;

const edits = useMetricAtom("prove-population-edits");
const skips = useMetricAtom("prove-population-skips");

// These callbacks are serialized to the browser, where the iso helpers do not exist.
const SERIALIZED_CALLBACK: RuleConfig<TS> = {
  rule: {
    kind: "call_expression",
    has: {
      field: "function",
      kind: "member_expression",
      has: { field: "property", regex: "^(evaluate|evaluateAll|evaluateHandle|waitForFunction|addInitScript|\\$eval|\\$\\$eval)$" },
    },
  },
};

const OPTIONAL_HOLDERS = new Set(["member_expression", "subscript_expression", "call_expression"]);

function spineObject(node: SgNode<TS>): SgNode<TS> | null {
  if (!OPTIONAL_HOLDERS.has(node.kind())) {
    return null;
  }
  return node.field(node.kind() === "call_expression" ? "function" : "object");
}

const isOptional = (node: SgNode<TS>): boolean => node.children().some((child) => child.kind() === "optional_chain");

/** True when an optional link sits on the node's object spine, the part ESTree wraps in one ChainExpression. */
function hasOptionalSpine(node: SgNode<TS>): boolean {
  for (let current: SgNode<TS> | null = node; current !== null; current = spineObject(current)) {
    if (OPTIONAL_HOLDERS.has(current.kind()) && isOptional(current)) {
      return true;
    }
  }
  return false;
}

/** The node's text with each optional link on its spine replaced by a `present(...)` narrowing of its object. */
function narrowed(node: SgNode<TS>): string {
  const object = spineObject(node);
  if (object === null) {
    return node.text();
  }
  const rest = node.text().slice(object.text().length);
  if (!isOptional(node)) {
    return `${narrowed(object)}${rest}`;
  }
  const link = rest.trimStart();
  const tail = node.kind() === "member_expression" ? `.${link.slice(2)}` : link.slice(2);
  return `${PRESENT}(${narrowed(object)})${tail}`;
}

const argumentsOf = (call: SgNode<TS>): SgNode<TS>[] => (call.field("arguments")?.children() ?? []).filter((child) => child.isNamed());

/** `expect(x)` followed by `.not`, returning the matcher call so its arguments narrow too. */
function negatedMatcher(expectCall: SgNode<TS>): SgNode<TS> | null {
  const not = expectCall.parent();
  if (not?.kind() !== "member_expression" || not.field("property")?.text() !== "not") {
    return null;
  }
  const matcher = not.parent();
  const call = matcher?.parent();
  return matcher?.kind() === "member_expression" && call?.kind() === "call_expression" ? call : null;
}

interface Planned {
  readonly edits: Edit[];
  readonly helpers: Set<string>;
  readonly file: string;
  readonly skipped: ReadonlySet<string>;
  readonly filterSitesPerLine: Map<number, number>;
}

// The skips file lives in the target directory so a directory fixture can carry its own; the sandbox allows that read.
const DEFAULT_SKIPS_FILE = "codemod-prove-population-skips.json";

/** The `<path>:<line>:<ordinal>` filter sites the skips file names, or none when the target holds no such file. */
function readSkipped(targetDir: string, skipsFile: string): ReadonlySet<string> {
  const at = join(targetDir, skipsFile);
  // jssg-types declares no `existsSync`, so the directory listing answers whether the file is there.
  if (!readdirSync(path.dirname(at)).includes(path.basename(at))) {
    return new Set();
  }
  const parsed: unknown = JSON.parse(readFileSync(at, "utf8"));
  const sites = Array.isArray(parsed) ? parsed.filter((site) => typeof site === "string") : [];
  if (!Array.isArray(parsed) || sites.length !== parsed.length) {
    failStep(`${skipsFile}: expected an array of "<path>:<line>:<ordinal>" filter sites`);
  }
  return new Set(sites);
}

function planChain(expectCall: SgNode<TS>, subject: SgNode<TS>, plan: Planned): void {
  const matcher = negatedMatcher(expectCall);
  if (matcher === null || !hasOptionalSpine(subject)) {
    return;
  }
  for (const node of [subject, ...argumentsOf(matcher)]) {
    if (hasOptionalSpine(node)) {
      plan.edits.push(node.replace(narrowed(node)));
    }
  }
  plan.helpers.add(PRESENT);
  edits.increment({ shape: "chain-not" });
}

const EQUALITY_MATCHERS = new Set(["toBe", "toEqual", "toStrictEqual"]);

/** Whether the check holds the subject false: `.toBe(false)`, `.toBeFalsy()`, `.not.toBe(true)` or `.not.toBeTruthy()`. */
function heldFalse(expectCall: SgNode<TS>): boolean {
  const first = expectCall.parent();
  const negated = first?.kind() === "member_expression" && first.field("property")?.text() === "not";
  const matcher = negated ? first.parent() : first;
  const call = matcher?.parent();
  if (matcher?.kind() !== "member_expression" || call?.kind() !== "call_expression") {
    return false;
  }
  const name = matcher.field("property")?.text() ?? "";
  const args = argumentsOf(call).map((arg) => arg.text());
  const expected = negated ? "true" : "false";
  return (EQUALITY_MATCHERS.has(name) && args.length === 1 && args[0] === expected) || name === (negated ? "toBeTruthy" : "toBeFalsy");
}

/** The matcher name and its single argument's text when the check is not negated: `.toEqual([])` gives `toEqual`, `[]`. */
function plainMatcher(expectCall: SgNode<TS>): { readonly name: string; readonly arg: string } | null {
  const matcher = expectCall.parent();
  const call = matcher?.parent();
  if (matcher?.kind() !== "member_expression" || call?.kind() !== "call_expression") {
    return null;
  }
  const name = matcher.field("property")?.text() ?? "";
  const args = argumentsOf(call);
  return args.length === 1 && args[0] !== undefined ? { name, arg: args[0].text() } : null;
}

const EMPTY_LIST_MATCHERS = new Set(["toEqual", "toStrictEqual"]);

/** Whether the check holds a list empty: `.toEqual([])`, `.toStrictEqual([])` or `.toHaveLength(0)`. */
function heldEmpty(expectCall: SgNode<TS>): boolean {
  const matcher = plainMatcher(expectCall);
  return matcher !== null && ((EMPTY_LIST_MATCHERS.has(matcher.name) && matcher.arg === "[]") || (matcher.name === "toHaveLength" && matcher.arg === "0"));
}

/** Whether the check holds a count zero: `.toBe(0)`, `.toEqual(0)` or `.toStrictEqual(0)`. */
function heldZero(expectCall: SgNode<TS>): boolean {
  const matcher = plainMatcher(expectCall);
  return matcher !== null && EQUALITY_MATCHERS.has(matcher.name) && matcher.arg === "0";
}

const methodCallee = (node: SgNode<TS> | null): SgNode<TS> | null => {
  const callee = node?.kind() === "call_expression" ? node.field("function") : null;
  return callee?.kind() === "member_expression" ? callee : null;
};

/** The `filter` callee under an empty-equality check: the subject itself, or the object of the subject's `.length`. */
function emptyFilterCallee(expectCall: SgNode<TS>, subject: SgNode<TS>): SgNode<TS> | null {
  if (heldEmpty(expectCall)) {
    const callee = methodCallee(subject);
    return callee?.field("property")?.text() === "filter" ? callee : null;
  }
  if (subject.kind() === "member_expression" && !isOptional(subject) && subject.field("property")?.text() === "length" && heldZero(expectCall)) {
    const callee = methodCallee(subject.field("object"));
    return callee?.field("property")?.text() === "filter" ? callee : null;
  }
  return null;
}

/**
 * `every` holds on an empty list, `some` held false is the same check, and a filtered list held empty passes when
 * its source is empty: each proves the receiver first.
 */
function planProven(expectCall: SgNode<TS>, subject: SgNode<TS>, plan: Planned): void {
  const callee = methodCallee(subject);
  const method = callee?.field("property")?.text();
  if (method === "every") {
    planReceiver(callee, "every", plan);
  } else if (method === "some" && heldFalse(expectCall)) {
    planReceiver(callee, "some-false", plan);
  }
  const filter = emptyFilterCallee(expectCall, subject);
  if (filter === null) {
    return;
  }
  const line = expectCall.range().start.line + 1;
  const ordinal = plan.filterSitesPerLine.get(line) ?? 0;
  plan.filterSitesPerLine.set(line, ordinal + 1);
  if (plan.skipped.has(`${plan.file}:${String(line)}:${String(ordinal)}`)) {
    skips.increment({ reason: "planned-skip" });
    return;
  }
  planReceiver(filter, "filter-empty", plan);
}

function planReceiver(callee: SgNode<TS> | null, shape: string, plan: Planned): void {
  if (callee === null || isOptional(callee)) {
    return;
  }
  const receiver = callee.field("object");
  if (receiver === null) {
    return;
  }
  if (receiver.kind() === "call_expression" && receiver.field("function")?.text() === NON_EMPTY) {
    skips.increment({ reason: "already-proven" });
    return;
  }
  if (hasOptionalSpine(receiver)) {
    plan.helpers.add(PRESENT);
  }
  plan.edits.push(receiver.replace(`${NON_EMPTY}(${narrowed(receiver)})`));
  plan.helpers.add(NON_EMPTY);
  edits.increment({ shape });
}

function sourceOf(statement: SgNode<TS>): string | undefined {
  return statement
    .field("source")
    ?.find({ rule: { kind: "string_fragment" } })
    ?.text();
}

/** Kit files import the helper by relative path; every other test imports it through the iso door. */
function moduleFor(filename: string): string {
  const at = filename.indexOf(KIT_ROOT);
  if (at === -1) {
    return DOOR;
  }
  const repoRoot = filename.slice(0, at);
  const relative = path.relative(path.dirname(filename), `${repoRoot}${KIT_HOME}`);
  return relative.startsWith(".") ? relative : `./${relative}`;
}

function importEdits(rootNode: SgNode<TS>, module: string, helpers: ReadonlySet<string>): Edit[] {
  const imports = rootNode.findAll({ rule: { kind: "import_statement" } });
  const isTypeOnly = (statement: SgNode<TS>): boolean => statement.children().some((child) => child.kind() === "type");
  const existing = imports.find((statement) => sourceOf(statement) === module && !isTypeOnly(statement));
  const imported = new Set(
    imports.flatMap((statement) =>
      isTypeOnly(statement) ? [] : statement.findAll({ rule: { kind: "import_specifier" } }).map((specifier) => specifier.text()),
    ),
  );
  const missing = [...helpers].filter((helper) => !imported.has(helper)).sort();
  if (missing.length === 0) {
    return [];
  }
  const last = existing
    ?.find({ rule: { kind: "named_imports" } })
    ?.findAll({ rule: { kind: "import_specifier" } })
    .at(-1);
  if (last !== undefined) {
    const { end } = last.range();
    return [{ startPos: end.index, endPos: end.index, insertedText: `, ${missing.join(", ")}` }];
  }
  const lastImport = imports.at(-1);
  const at = lastImport === undefined ? 0 : lastImport.range().end.index;
  const line = `import { ${missing.join(", ")} } from "${module}";`;
  return [{ startPos: at, endPos: at, insertedText: lastImport === undefined ? `${line}\n` : `\n${line}` }];
}

const codemod: Codemod<TS> = (root, options) => {
  const filename = root.filename();
  if (filename.endsWith(KIT_HOME)) {
    skips.increment({ reason: "helper-file" });
    return Promise.resolve(null);
  }
  const rootNode = root.root();
  const plan: Planned = {
    edits: [],
    helpers: new Set(),
    file: root.relativeFilename(),
    skipped: readSkipped(options.targetDir, options.params["skips"] ?? DEFAULT_SKIPS_FILE),
    filterSitesPerLine: new Map(),
  };
  for (const expectCall of rootNode.findAll(EXPECT_CALL)) {
    const [subject] = argumentsOf(expectCall);
    if (subject === undefined) {
      continue;
    }
    if (expectCall.ancestors().some((ancestor) => ancestor.matches(SERIALIZED_CALLBACK))) {
      skips.increment({ reason: "serialized-callback" });
      continue;
    }
    planChain(expectCall, subject, plan);
    planProven(expectCall, subject, plan);
  }
  if (plan.edits.length === 0) {
    return Promise.resolve(null);
  }
  return Promise.resolve(rootNode.commitEdits([...plan.edits, ...importEdits(rootNode, moduleFor(filename), plan.helpers)]));
};

export default codemod;
