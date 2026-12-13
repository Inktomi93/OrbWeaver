// Rewrites `x.type === "Identifier"` and `case "Identifier":` into the typescript-eslint enum member, which
// `@typescript-eslint/no-unsafe-enum-comparison` demands and which narrows a TSESTree union the same way.
//
// Another AST shares the `type` member and its names (regexpp's `AST.Element` has a `"Group"` type), so a comparison
// whose receiver is declared with a type imported from another module stays. A receiver with no annotation is taken as
// typescript-eslint's: a wrong rewrite compares a foreign union with the enum, which `pnpm typecheck` refuses.
import type { Codemod, Edit, GetSelector, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { warn } from "codemod/runtime";
import { importBinding } from "../../lib/binding.ts";
import { nearestBinder } from "../../lib/scope.ts";
import { memberName, unwrap } from "../../lib/syntax.ts";
import { count, withCounts } from "../../tally.ts";

const UTILS = "@typescript-eslint/utils";
const NODE_ENUM = "AST_NODE_TYPES";
const TOKEN_ENUM = "AST_TOKEN_TYPES";
const SCOPE_ENUM = "TSESLint";

// Names that only exist on the scope-manager enums or the token enum; every other PascalCase name is an AST_NODE_TYPES member.
const SCOPE_TYPES: Readonly<Record<string, string>> = {
  function: "function",
  global: "global",
  module: "module",
  "function-expression-name": "functionExpressionName",
};
const DEFINITION_TYPES = new Set(["ClassName", "FunctionName", "ImplicitGlobalVariable", "ImportBinding", "Parameter", "TSEnumName", "Variable"]);
const TOKEN_TYPES = new Set(["Block", "Boolean", "Keyword", "Line", "Null", "Numeric", "Punctuator", "RegularExpression", "String", "Template"]);
// Names shared by two enums; the receiver's own name picks the family.
const SHARED_WITH_TOKEN = new Set(["Identifier", "JSXIdentifier", "JSXText", "PrivateIdentifier"]);
const TOKEN_RECEIVER = /token|comment/iu;
const DEFINITION_RECEIVER = /def/iu;
const NODE_NAME = /^[A-Z][A-Za-z]*$/u;

const TYPE_COMPARISON = {
  rule: {
    kind: "binary_expression",
    has: { field: "operator", regex: "^[!=]==$" },
  },
} as const;
const SWITCH_ON_TYPE = { rule: { kind: "switch_statement" } } as const;

/** Pre-filter: only files that already import typescript-eslint's utils can hold its enums. */
export const getSelector: GetSelector<TS> = () => ({ rule: { kind: "string", regex: UTILS, inside: { kind: "import_statement" } } });

interface Reference {
  readonly enumName: string;
  readonly text: string;
}

const TYPE_MEMBER = "type";
const UTILS_SCOPE = "@typescript-eslint/";
const DECLARING_KINDS: ReadonlySet<string> = new Set(["required_parameter", "optional_parameter", "variable_declarator"]);

interface Receiver {
  /** The receiver's text, which picks between enums that share a name; empty for a bare `type`. */
  readonly text: string;
  /** The name the receiver chain starts from: `node` in `node.callee.type`. */
  readonly root: SgNode<TS> | null;
}

// The expression one step down a member chain: an access's object, a call's callee.
function chainStep(node: SgNode<TS>): SgNode<TS> | null {
  if (node.is("member_expression")) {
    return node.field("object");
  }
  if (node.is("subscript_expression")) {
    return node.field("object");
  }
  return node.is("call_expression") ? node.field("function") : null;
}

// The name a member chain starts from, through calls, accesses and wrappers.
function chainRoot(node: SgNode<TS>): SgNode<TS> | null {
  const bare = unwrap(node);
  if (bare.is("identifier")) {
    return bare;
  }
  const inner = chainStep(bare);
  return inner === null ? null : chainRoot(inner);
}

function receiverOf(side: SgNode<TS>): Receiver | null {
  const typeSide = unwrap(side);
  if (typeSide.is("identifier")) {
    return typeSide.text() === TYPE_MEMBER ? { text: "", root: typeSide } : null;
  }
  const object = chainStep(typeSide);
  return object !== null && memberName(typeSide) === TYPE_MEMBER ? { text: object.text(), root: chainRoot(object) } : null;
}

/** The module a receiver's declared type is imported from, when its annotation names an import; null otherwise. */
function declaredTypeModule(root: SgNode<TS>): string | null {
  const binding = nearestBinder(root, [root.text()]);
  const holder = binding?.node.ancestors().find((ancestor) => DECLARING_KINDS.has(ancestor.kind()));
  const annotation = holder?.field("type");
  const typeName = annotation?.find({ rule: { any: [{ kind: "identifier" }, { kind: "type_identifier" }] } });
  return typeName === null || typeName === undefined ? null : (importBinding(root.getRoot().root(), typeName.text())?.from ?? null);
}

const isForeign = (receiver: Receiver): boolean => {
  const module = receiver.root === null ? null : declaredTypeModule(receiver.root);
  return module !== null && !module.startsWith(UTILS_SCOPE);
};

function enumReference(name: string, receiver: string): Reference | null {
  const scope = SCOPE_TYPES[name];
  if (scope !== undefined) {
    return { enumName: SCOPE_ENUM, text: `${SCOPE_ENUM}.Scope.ScopeType.${scope}` };
  }
  if (DEFINITION_TYPES.has(name) || (name === "CatchClause" && DEFINITION_RECEIVER.test(receiver))) {
    return { enumName: SCOPE_ENUM, text: `${SCOPE_ENUM}.Scope.DefinitionType.${name}` };
  }
  if (TOKEN_TYPES.has(name) || (SHARED_WITH_TOKEN.has(name) && TOKEN_RECEIVER.test(receiver))) {
    return { enumName: TOKEN_ENUM, text: `${TOKEN_ENUM}.${name}` };
  }
  return NODE_NAME.test(name) ? { enumName: NODE_ENUM, text: `${NODE_ENUM}.${name}` } : null;
}

function stringValue(node: SgNode<TS> | null): string | null {
  if (node === null || !node.is("string")) {
    return null;
  }
  const text = node.text();
  return text.length > 2 ? text.slice(1, -1) : null;
}

interface Specifiers {
  readonly names: readonly string[];
  readonly braces: SgNode<TS>;
}

function specifiersOf(statement: SgNode<TS>): Specifiers | null {
  const braces = statement.find({ rule: { kind: "named_imports" } });
  if (braces === null) {
    return null;
  }
  return { braces, names: braces.findAll({ rule: { kind: "import_specifier" } }).map((specifier) => specifier.text()) };
}

function replaceBraces(specifiers: Specifiers, names: readonly string[]): Edit {
  return { startPos: specifiers.braces.range().start.index, endPos: specifiers.braces.range().end.index, insertedText: `{ ${names.join(", ")} }` };
}

interface TypeImportCleanup {
  readonly edits: readonly Edit[];
  readonly emptied: SgNode<TS> | null;
}

/** One binding cannot be both `import type { TSESLint }` and a value import, so the type import gives it up. */
function releaseScopeBinding(typeImports: readonly SgNode<TS>[]): TypeImportCleanup {
  const edits: Edit[] = [];
  let emptied: SgNode<TS> | null = null;
  for (const statement of typeImports) {
    const specifiers = specifiersOf(statement);
    if (specifiers?.names.includes(SCOPE_ENUM) !== true) {
      continue;
    }
    const rest = specifiers.names.filter((name) => name !== SCOPE_ENUM);
    if (rest.length > 0) {
      edits.push(replaceBraces(specifiers, rest));
    } else {
      emptied = statement;
    }
  }
  return { edits, emptied };
}

function importEdits(statements: readonly SgNode<TS>[], needed: ReadonlySet<string>): Edit[] {
  const utilsImports = statements.filter((statement) => stringValue(statement.field("source")) === UTILS);
  const typeImports = utilsImports.filter((statement) => /^import\s+type\b/u.test(statement.text()));
  const valueImport = utilsImports.find((statement) => !typeImports.includes(statement) && specifiersOf(statement) !== null);
  const cleanup = needed.has(SCOPE_ENUM) ? releaseScopeBinding(typeImports) : { edits: [], emptied: null };
  const edits: Edit[] = [...cleanup.edits];
  const existing = valueImport === undefined ? null : specifiersOf(valueImport);
  const names = [...new Set([...needed, ...(existing?.names ?? [])])].sort();
  if (existing !== null) {
    edits.push(replaceBraces(existing, names));
    if (cleanup.emptied !== null) {
      edits.push({ startPos: cleanup.emptied.range().start.index, endPos: cleanup.emptied.range().end.index + 1, insertedText: "" });
    }
    return edits;
  }
  const statementText = `import { ${names.join(", ")} } from "${UTILS}";`;
  if (cleanup.emptied !== null) {
    edits.push({ startPos: cleanup.emptied.range().start.index, endPos: cleanup.emptied.range().end.index, insertedText: statementText });
    return edits;
  }
  const anchor = utilsImports.at(-1);
  if (anchor !== undefined) {
    edits.push({ startPos: anchor.range().end.index, endPos: anchor.range().end.index, insertedText: `\n${statementText}` });
  }
  return edits;
}

interface Site {
  readonly literal: SgNode<TS>;
  readonly receiver: Receiver;
}

function comparisonSites(rootNode: SgNode<TS>): Site[] {
  const sites: Site[] = [];
  for (const comparison of rootNode.findAll(TYPE_COMPARISON)) {
    const left = comparison.field("left");
    const right = comparison.field("right");
    if (left === null || right === null) {
      continue;
    }
    const leftReceiver = receiverOf(left);
    const rightReceiver = receiverOf(right);
    if (leftReceiver !== null && right.is("string")) {
      sites.push({ literal: right, receiver: leftReceiver });
    } else if (rightReceiver !== null && left.is("string")) {
      sites.push({ literal: left, receiver: rightReceiver });
    }
  }
  return sites;
}

function caseSites(rootNode: SgNode<TS>): Site[] {
  const sites: Site[] = [];
  for (const statement of rootNode.findAll(SWITCH_ON_TYPE)) {
    const discriminant = statement.field("value");
    const receiver = discriminant === null ? null : receiverOf(discriminant);
    if (receiver === null) {
      continue;
    }
    for (const switchCase of statement.findAll({ rule: { kind: "switch_case" } })) {
      const literal = switchCase.field("value");
      if (literal !== null) {
        sites.push({ literal, receiver });
      }
    }
  }
  return sites;
}

const codemod: Codemod<TS> = withCounts((root) => {
  const rootNode = root.root();
  const statements = rootNode.findAll({ rule: { kind: "import_statement" } });
  if (!statements.some((statement) => stringValue(statement.field("source")) === UTILS)) {
    return Promise.resolve(null);
  }
  const edits: Edit[] = [];
  const needed = new Set<string>();
  for (const { literal, receiver } of [...comparisonSites(rootNode), ...caseSites(rootNode)]) {
    const name = stringValue(literal);
    const reference = name === null ? null : enumReference(name, receiver.text);
    if (reference === null) {
      continue;
    }
    if (isForeign(receiver)) {
      count("skipped", "foreign AST");
      warn(`skipped ${root.relativeFilename()} ${receiver.text}.type === ${literal.text()}: the receiver's type is not typescript-eslint's`, {
        receiver: receiver.text,
      });
      continue;
    }
    needed.add(reference.enumName);
    edits.push(literal.replace(reference.text));
  }
  if (edits.length === 0) {
    return Promise.resolve(null);
  }
  edits.push(...importEdits(statements, needed));
  return Promise.resolve(rootNode.commitEdits(edits));
});

export default codemod;
