// Rewrites a bare built-in provider id to its constant from provider-id.ts, but only where the string is a provider id by
// position: a `providerId`/`provider` field, the first argument of a provider-taking call, or a PROVIDER-named constant.
// A model id, a wire or api name and a URL stay text even when they spell the same word.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod:ast-grep";
// The TSX grammar is a superset; the TypeScript step's nodes carry the same kinds.
import type TS from "codemod:ast-grep/langs/tsx";

const CONSTANT_MODULE = "@orb/contracts/inference";

const CONSTANT_OF_ID: ReadonlyMap<string, string> = new Map([
  ["vllm", "VLLM_PROVIDER_ID"],
  ["openrouter", "OPENROUTER_PROVIDER_ID"],
  ["literouter", "LITEROUTER_PROVIDER_ID"],
  ["nanogpt", "NANOGPT_PROVIDER_ID"],
  ["openai", "OPENAI_PROVIDER_ID"],
  ["custom-openai", "CUSTOM_OPENAI_PROVIDER_ID"],
]);

const PROVIDER_FIELDS: ReadonlySet<string> = new Set(["providerId", "provider"]);
// The first argument of these is a provider id.
const PROVIDER_CALLEES: ReadonlySet<string> = new Set(["providerIdSchema.parse", "builtinProvider", "testProviderId", "builtinImageBaseUrl"]);
// Test-local helpers that take the provider id among their arguments; every string argument they get is checked.
const PROVIDER_HELPERS: ReadonlySet<string> = new Set([
  "counterFor",
  "bind",
  "generationOf",
  "inputOf",
  "samplerTurn",
  "chatTurn",
  "rerankBody",
  "keyCheck",
  "imageConnection",
  "created",
  "productionGeneration",
  "sentOnEndpoint",
  "keyNamesOf",
  "pushRecentModel",
  "turn",
  "ask",
  "shipped",
  "draftEntries",
  "listedWithWarnings",
  "compatibleImages",
  "embedFacts",
  "minimumOf",
  "turnsOf",
  "endpointCatalogKey",
  "verdicts",
]);
const PROVIDER_CONSTANT_NAME = /(?:^|_)PROVIDER(?:_ID)?$|^(?:CUSTOM|CUSTOM_ROW|HOSTED|OPENROUTER|NANOGPT|LITEROUTER|VLLM|OPENAI)$/u;
const PROVIDER_OPERAND = /(?:^|\.)(?:providerId|provider)$/u;

const STRING_VALUE: RuleConfig<TS> = { rule: { kind: "string" } };

export const getSelector: GetSelector<TS> = () => ({ rule: { kind: "string" } });

function constantOf(node: SgNode<TS>): string | undefined {
  return CONSTANT_OF_ID.get(node.text().slice(1, -1));
}

function isValueOf(parent: SgNode<TS>, node: SgNode<TS>): boolean {
  return parent.field("value")?.id() === node.id();
}

function inCall(parent: SgNode<TS>, node: SgNode<TS>): boolean {
  const call = parent.parent();
  if (call?.kind() !== "call_expression") {
    return false;
  }
  // A member call is named by its last segment: `tabA.pushRecentModel` is the helper `pushRecentModel`.
  const callee = (call.field("function")?.text() ?? "").replace(/^.*\.(?=[A-Za-z_]+$)(?!parse$)/u, "");
  const isFirst =
    parent
      .children()
      .find((child) => child.isNamed())
      ?.id() === node.id();
  if (callee === "castId") {
    return isFirst && call.field("type_arguments")?.text() === "<ProviderId>";
  }
  return PROVIDER_HELPERS.has(callee) || (isFirst && PROVIDER_CALLEES.has(callee));
}

// A provider-id string in the type of a `providerId` parameter or property becomes `typeof CONSTANT`.
function inProviderIdType(literalType: SgNode<TS>): boolean {
  let above: SgNode<TS> | null = literalType.parent();
  while (above?.kind() === "union_type") {
    above = above.parent();
  }
  return above?.kind() === "type_annotation" && /^(?:readonly )?providerId\b/u.test(above.parent()?.text() ?? "");
}

function inComparison(parent: SgNode<TS>, node: SgNode<TS>): boolean {
  const operator = parent.field("operator")?.text();
  const other = parent.field("left")?.id() === node.id() ? parent.field("right") : parent.field("left");
  return (operator === "===" || operator === "!==") && PROVIDER_OPERAND.test(other?.text() ?? "");
}

// Whether the string stands where a provider id is read: the field, a provider-taking call, a comparison against a
// provider field, a `providerId` type, or the constant's initializer.
function inProviderPosition(node: SgNode<TS>): boolean {
  const parent = node.parent();
  if (parent === null) {
    return false;
  }
  const kind: string = parent.kind();
  switch (kind) {
    case "pair":
      return isValueOf(parent, node) && PROVIDER_FIELDS.has(parent.field("key")?.text() ?? "");
    case "arguments":
      return inCall(parent, node);
    case "literal_type":
      return inProviderIdType(parent);
    case "binary_expression":
      return inComparison(parent, node);
    case "variable_declarator":
      return isValueOf(parent, node) && PROVIDER_CONSTANT_NAME.test(parent.field("name")?.text() ?? "");
    default:
      return false;
  }
}

function importsBinding(statements: readonly SgNode<TS>[], binding: string): boolean {
  return statements.some((statement) =>
    statement.findAll({ rule: { kind: "import_specifier" } }).some((specifier) => (specifier.field("alias") ?? specifier.field("name"))?.text() === binding),
  );
}

// The last specifier of a value import from the constants' module; a type-only import cannot carry a value.
function valueImportTail(statements: readonly SgNode<TS>[]): SgNode<TS> | undefined {
  const statement = statements.find(
    (candidate) => candidate.field("source")?.text().slice(1, -1) === CONSTANT_MODULE && !candidate.children().some((child) => child.kind() === "type"),
  );
  return statement?.findAll({ rule: { kind: "import_specifier" } }).at(-1);
}

function importEdits(rootNode: SgNode<TS>, needed: ReadonlySet<string>): Edit[] {
  const statements = rootNode.findAll({ rule: { kind: "import_statement" } });
  const last = statements.at(-1);
  const missing = [...needed].filter((binding) => !importsBinding(statements, binding)).sort();
  if (missing.length === 0 || last === undefined) {
    return [];
  }
  const tail = valueImportTail(statements);
  if (tail !== undefined) {
    const at = tail.range().end.index;
    return [{ startPos: at, endPos: at, insertedText: `, ${missing.join(", ")}` }];
  }
  const at = last.range().end.index;
  return [{ startPos: at, endPos: at, insertedText: `\nimport { ${missing.join(", ")} } from "${CONSTANT_MODULE}";` }];
}

const codemod: Codemod<TS> = (root) => {
  const rootNode = root.root();
  const edits: Edit[] = [];
  const needed = new Set<string>();
  for (const node of rootNode.findAll(STRING_VALUE)) {
    const constant = constantOf(node);
    if (constant !== undefined && inProviderPosition(node)) {
      const typeNode = node.parent();
      edits.push(typeNode?.kind() === "literal_type" ? typeNode.replace(`typeof ${constant}`) : node.replace(constant));
      needed.add(constant);
    }
  }
  if (edits.length === 0) {
    return Promise.resolve(null);
  }
  return Promise.resolve(rootNode.commitEdits([...edits, ...importEdits(rootNode, needed)]));
};

export default codemod;
