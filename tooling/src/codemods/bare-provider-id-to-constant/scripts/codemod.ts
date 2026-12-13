// Rewrites a bare built-in provider id to its constant from provider-id.ts, but only where the string is a provider id by
// position: a `providerId`/`provider` field, the first argument of a provider-taking call, or a PROVIDER-named constant.
// A model id, a wire or api name and a URL stay text even when they spell the same word.
//
// The constant must mean the one provider-id.ts declares: the string a constant is declared with stays, and a site where
// the constant's name already reads a local or another module's import is refused. Scope: every TypeScript and TSX file
// of the target but dependencies and codemod fixtures, since a bare id is drift wherever `orb/no-route-identity-branch`
// reaches or not. Each rewritten and refused site is reported by its key (`lib/site-key.ts`).

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
// The TSX grammar is a superset; the TypeScript step's nodes carry the same kinds.
import type TS from "codemod/ast-grep/langs/tsx";
import { warn } from "codemod/runtime";
import { bindsPlanned } from "../../lib/binding.ts";
import { deleteMembers } from "../../lib/members.ts";
import { nearestBinder } from "../../lib/scope.ts";
import { SiteKeys } from "../../lib/site-key.ts";
import { keyText, memberName, outerOf, stringText, unwrap } from "../../lib/syntax.ts";
import { attach, count, withCounts } from "../../tally.ts";

const CONSTANT_MODULE = "@orb/contracts/inference";
const CONSTANT_HOME = "packages/contracts/src/inference/provider-id.ts";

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

const STRING_VALUE: RuleConfig<TS> = { rule: { kind: "string" } };

export const getSelector: GetSelector<TS> = () => ({ rule: { kind: "string" } });

function constantOf(node: SgNode<TS>): string | undefined {
  const text = stringText(node);
  return text === undefined ? undefined : CONSTANT_OF_ID.get(text);
}

function isValueOf(parent: SgNode<TS>, node: SgNode<TS>): boolean {
  return parent.field("value")?.id() === node.id();
}

// A comparison operand that reads a provider id: `providerId`, `x.provider`, `x["providerId"]`.
function readsProviderId(operand: SgNode<TS> | null): boolean {
  if (operand === null) {
    return false;
  }
  const bare = unwrap(operand);
  const name = bare.kind() === "identifier" ? bare.text() : memberName(bare);
  return name !== undefined && PROVIDER_FIELDS.has(name);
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
  return (operator === "===" || operator === "!==") && readsProviderId(other);
}

// Whether the string stands where a provider id is read: the field, a provider-taking call, a comparison against a
// provider field, a `providerId` type, or the constant's initializer.
function inProviderPosition(literal: SgNode<TS>): boolean {
  // `"vllm" as const` and `("vllm")` stand where the string does.
  const node = outerOf(literal);
  const parent = node.parent();
  if (parent === null) {
    return false;
  }
  const kind: string = parent.kind();
  switch (kind) {
    case "pair":
      return isValueOf(parent, node) && PROVIDER_FIELDS.has(keyText(parent.field("key")) ?? "");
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

/** The constant's own declaration: `export const VLLM_PROVIDER_ID = "vllm"` is the constant, never a use of it. */
function declaresConstant(literal: SgNode<TS>, constant: string): boolean {
  const parent = outerOf(literal).parent();
  return parent?.kind() === "variable_declarator" && parent.field("name")?.text() === constant;
}

const REFUSALS = ["local", "other-import"] as const;
type Refusal = (typeof REFUSALS)[number];

/**
 * What the constant's name reads at the site: nothing yet (the import is added), the constants' own export, or a
 * binding that is not the constant, which refuses the site.
 */
function constantBinding(literal: SgNode<TS>, constant: string, language: string): "absent" | "constant" | Refusal {
  const binding = nearestBinder(literal, [constant]);
  if (binding === undefined) {
    return "absent";
  }
  if (binding.kind !== "import") {
    return "local";
  }
  return bindsPlanned(binding.node, { name: constant, from: CONSTANT_MODULE, declaredIn: CONSTANT_HOME }, language) ? "constant" : "other-import";
}

// The last specifier of a value import from the constants' module; a type-only import cannot carry a value.
function valueImportTail(statements: readonly SgNode<TS>[]): SgNode<TS> | undefined {
  const statement = statements.find(
    (candidate) => candidate.field("source")?.text().slice(1, -1) === CONSTANT_MODULE && !candidate.children().some((child) => child.kind() === "type"),
  );
  return statement?.findAll({ rule: { kind: "import_specifier" } }).at(-1);
}

const isTypeOnly = (node: SgNode<TS>): boolean => node.children().some((child) => child.kind() === "type");

// The specifiers of the constants' module that import one of `names` as a type only: the value import replaces them.
function typeOnlySpecifiers(statements: readonly SgNode<TS>[], names: ReadonlySet<string>): readonly SgNode<TS>[] {
  return statements
    .filter((statement) => {
      const source = statement.field("source");
      return source !== null && stringText(source) === CONSTANT_MODULE;
    })
    .flatMap((statement) =>
      statement
        .findAll({ rule: { kind: "import_specifier" } })
        .filter((specifier) => names.has(specifier.field("name")?.text() ?? "") && (isTypeOnly(statement) || isTypeOnly(specifier))),
    );
}

function importEdits(rootNode: SgNode<TS>, needed: ReadonlySet<string>): Edit[] {
  const statements = rootNode.findAll({ rule: { kind: "import_statement" } });
  const last = statements.at(-1);
  const missing = [...needed].sort();
  if (missing.length === 0 || last === undefined) {
    return [];
  }
  const typeOnly = typeOnlySpecifiers(statements, needed);
  // A type-only import whose every name the value import takes becomes that value import in place.
  const whole = statements.find((statement) => {
    const specifiers = statement.findAll({ rule: { kind: "import_specifier" } });
    return isTypeOnly(statement) && specifiers.length > 0 && specifiers.every((specifier) => typeOnly.some((each) => each.id() === specifier.id()));
  });
  if (whole !== undefined) {
    return [whole.replace(`import { ${missing.join(", ")} } from "${CONSTANT_MODULE}";`)];
  }
  const dropped = deleteMembers(typeOnly);
  const tail = valueImportTail(statements);
  if (tail !== undefined) {
    const at = tail.range().end.index;
    return [...dropped, { startPos: at, endPos: at, insertedText: `, ${missing.join(", ")}` }];
  }
  const at = last.range().end.index;
  return [...dropped, { startPos: at, endPos: at, insertedText: `\nimport { ${missing.join(", ")} } from "${CONSTANT_MODULE}";` }];
}

const codemod: Codemod<TS> = withCounts((root, options) => {
  const rootNode = root.root();
  const keys = new SiteKeys(root.relativeFilename());
  const edits: Edit[] = [];
  const needed = new Set<string>();
  const rewritten: string[] = [];
  for (const node of rootNode.findAll(STRING_VALUE)) {
    const constant = constantOf(node);
    if (constant === undefined || !inProviderPosition(node) || declaresConstant(node, constant)) {
      continue;
    }
    const key = keys.keyOf(node);
    const binding = constantBinding(node, constant, options.language);
    if (binding === "local" || binding === "other-import") {
      count("refused", binding);
      warn(`refused ${key}: ${constant} here names ${binding === "local" ? "a local declaration" : "another module's import"}`, { site: key });
      continue;
    }
    const typeNode = node.parent();
    edits.push(typeNode?.kind() === "literal_type" ? typeNode.replace(`typeof ${constant}`) : node.replace(constant));
    count("rewritten", constant);
    rewritten.push(key);
    if (binding === "absent") {
      needed.add(constant);
    }
  }
  if (edits.length === 0) {
    return Promise.resolve(null);
  }
  attach("sites", rewritten);
  return Promise.resolve(rootNode.commitEdits([...edits, ...importEdits(rootNode, needed)]));
});

export default codemod;
