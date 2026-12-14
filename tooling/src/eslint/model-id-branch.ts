// A capability row file states a model fact only through a typed model table's field or a row's `match`, never by
// branching on a model id in code: an if-chain, a `startsWith` or a hand-written regex over the name decides a fact
// no table states and no row cites. The sibling rule `closed-model-ids.ts` reads the `match` patterns; this one reads
// the code around them.
//
// A model id is recognised by its type, never its name: a value the checker types as a model-id brand (`ModelId`,
// `LookupText<ModelId>`, `ModelTableId`), or as a key type a model table declares under the table home. A value derived
// from one stays one: through `?.`, `!` and a computed key, a string method on it (`toLowerCase`, `slice`), a call given
// it that answers text, a `const` bound to it, and a parameter it is passed to (a called function expression, or a
// callback over an array of ids). An id typed as plain `string` is out of sight; the row files take ids from the tables.
//
// Refused in a row file: a regex literal and a `RegExp` built at run time (a row's pattern is text the row compiler
// compiles); a model id compared with one literal text, or a `switch` over one; a string test on a model id
// (`startsWith`, `includes`, `localeCompare` and the rest); and a membership test given a model id (`includes`, `has`,
// `indexOf`, a pattern's `test` or `exec`). A table predicate that compares a fact (`samplers === "refused"`) reads a
// field, not an id, and passes.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import type { TypeServices } from "./checker.ts";
import { requireTypeServices } from "./checker.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const STRING_TESTS = new Set(["startsWith", "endsWith", "includes", "match", "matchAll", "search", "indexOf", "lastIndexOf", "localeCompare"]);
const MEMBERSHIP_TESTS = new Set(["includes", "has", "indexOf", "lastIndexOf", "test", "exec"]);
const MODEL_ID_BRANDS = new Set(["ModelId", "ModelTableId"]);
const EQUALITY = new Set(["===", "!==", "==", "!="]);
const TABLE_HOME = "packages/inference/src/capability/sources/models/";
const MESSAGE = `Branching on a model id decides a fact no table states. Add a field to the model's entry in its vendor's table under ${TABLE_HOME}, or a family pattern to a row's \`match\`.`;

const isTextLiteral = (node: TSESTree.Node): boolean =>
  (node.type === AST_NODE_TYPES.Literal && typeof node.value === "string") || node.type === AST_NODE_TYPES.TemplateLiteral;

const isRegexLiteral = (node: TSESTree.Node): boolean => node.type === AST_NODE_TYPES.Literal && "regex" in node;

const methodOf = (callee: TSESTree.Node): { readonly receiver: TSESTree.Expression; readonly name: string } | undefined =>
  callee.type === AST_NODE_TYPES.MemberExpression && callee.property.type === AST_NODE_TYPES.Identifier && !callee.computed
    ? { receiver: callee.object, name: callee.property.name }
    : undefined;

// The brand names a type carries: a kit brand's literal, or a zod brand's key, read off its symbol-keyed members.
function brandNames(checker: ts.TypeChecker, type: ts.Type): readonly string[] {
  return type.getProperties().flatMap((property) => {
    if (!property.escapedName.toString().startsWith("__@")) {
      return [];
    }
    const branded = checker.getNonNullableType(checker.getTypeOfSymbol(property));
    const members = branded.isUnion() ? branded.types : [branded];
    return members.flatMap((member) => (member.isStringLiteral() ? [member.value] : member.getProperties().map(({ name }) => name)));
  });
}

// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const isText = (type: ts.Type): boolean => (type.getFlags() & ts.TypeFlags.StringLike) !== 0;
const isTextType = (type: ts.Type): boolean => (type.isUnion() ? type.types.every(isText) : isText(type));

// Every key a model table names: the string literals of each type alias declared under the table home. A narrowed key
// keeps no alias, so a key type is known by its members, read once per program.
const tableKeysByProgram = new WeakMap<ts.Program, ReadonlySet<string>>();

// The literal members of each type alias `file` declares.
function aliasLiterals(checker: ts.TypeChecker, file: ts.SourceFile): readonly string[] {
  return file.statements.filter(ts.isTypeAliasDeclaration).flatMap((statement) => {
    const declared = checker.getTypeAtLocation(statement.name);
    return (declared.isUnion() ? declared.types : [declared]).flatMap((member) => (member.isStringLiteral() ? [member.value] : []));
  });
}

function tableKeysOf(program: ts.Program): ReadonlySet<string> {
  const known = tableKeysByProgram.get(program);
  if (known !== undefined) {
    return known;
  }
  const checker = program.getTypeChecker();
  const tables = program.getSourceFiles().filter((file) => file.fileName.replaceAll("\\", "/").includes(`/${TABLE_HOME}`));
  const keys = new Set(tables.flatMap((file) => aliasLiterals(checker, file)));
  tableKeysByProgram.set(program, keys);
  return keys;
}

// A key type a model table declares: a literal text type, or a union of them, each a model table's key.
function isTableKey(type: ts.Type, keys: ReadonlySet<string>): boolean {
  const members = type.isUnion() ? type.types : [type];
  return members.every((member) => member.isStringLiteral() && keys.has(member.value));
}

function isModelIdType(checker: ts.TypeChecker, keys: ReadonlySet<string>, raw: ts.Type): boolean {
  const type = checker.getNonNullableType(raw);
  if (isTableKey(type, keys)) {
    return true;
  }
  const members = type.isUnion() ? type.types : [type];
  return members.some((member) => brandNames(checker, member).some((name) => MODEL_ID_BRANDS.has(name)));
}

// One literal text type, so `model === GPT5` with `const GPT5 = "gpt-5"` reads as the literal it holds.
function isOneTextType(services: TypeServices, node: TSESTree.Node): boolean {
  return isTextLiteral(node) || services.checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(node)).isStringLiteral();
}

function createIdReader(services: TypeServices): (node: TSESTree.Node) => boolean {
  const { checker } = services;
  const keys = tableKeysOf(services.program);
  const typed = (node: TSESTree.Node): boolean => isModelIdType(checker, keys, checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(node)));
  const textAnswer = (node: TSESTree.Node): boolean =>
    isTextType(checker.getNonNullableType(checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(node))));

  // A parameter the code passes a model id to: a called function expression's argument, or a callback over an id array.
  const fedAnId = (parameter: TSESTree.Identifier, owner: TSESTree.Node, readsInner: (node: TSESTree.Node) => boolean): boolean => {
    if (owner.type !== AST_NODE_TYPES.ArrowFunctionExpression && owner.type !== AST_NODE_TYPES.FunctionExpression) {
      return false;
    }
    const position = owner.params.indexOf(parameter);
    const call = owner.parent;
    if (position < 0 || call.type !== AST_NODE_TYPES.CallExpression) {
      return false;
    }
    if (call.callee === owner) {
      const argument = call.arguments[position];
      return argument !== undefined && readsInner(argument);
    }
    const method = methodOf(call.callee);
    if (method === undefined || position !== 0 || !call.arguments.includes(owner)) {
      return false;
    }
    const receiver = checker.getNonNullableType(checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(method.receiver)));
    const element = checker.getIndexTypeOfType(receiver, ts.IndexKind.Number);
    return element !== undefined && isModelIdType(checker, keys, element);
  };

  // A name bound to an id: a `const` whose initialiser reads one, or a parameter fed one.
  const boundToAnId = (node: TSESTree.Identifier, readsInner: (node: TSESTree.Node) => boolean): boolean => {
    const declaration = checker.getSymbolAtLocation(services.esTreeNodeToTSNodeMap.get(node))?.valueDeclaration;
    const declared = declaration === undefined ? undefined : services.tsNodeToESTreeNodeMap.get(declaration);
    if (declared?.type === AST_NODE_TYPES.VariableDeclarator) {
      return declared.init !== null && declared.parent.kind === "const" && readsInner(declared.init);
    }
    return declared?.type === AST_NODE_TYPES.Identifier && fedAnId(declared, declared.parent, readsInner);
  };

  const reads = (node: TSESTree.Node, seen: ReadonlySet<TSESTree.Node> = new Set()): boolean => {
    if (seen.has(node)) {
      return false;
    }
    const next = new Set([...seen, node]);
    const again = (inner: TSESTree.Node): boolean => reads(inner, next);
    switch (node.type) {
      case AST_NODE_TYPES.ChainExpression:
        return again(node.expression);
      case AST_NODE_TYPES.TSNonNullExpression:
      case AST_NODE_TYPES.TSAsExpression:
        return again(node.expression);
      case AST_NODE_TYPES.CallExpression: {
        if (!textAnswer(node)) {
          return false;
        }
        const method = methodOf(node.callee);
        return (method !== undefined && again(method.receiver)) || node.arguments.some(again);
      }
      case AST_NODE_TYPES.Identifier:
        return typed(node) || boundToAnId(node, again);
      default:
        return typed(node);
    }
  };
  return (node) => reads(node);
}

/** Refuses code in a capability row file that branches on a model id instead of reading a table field. */
export const modelIdBranchRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const services = requireTypeServices(context);
    const readsAnId = createIdReader(services);
    const report = (node: TSESTree.Node): void => {
      context.report({ node, message: MESSAGE });
    };
    return {
      Literal: (node: TSESTree.Literal): void => {
        if (isRegexLiteral(node)) {
          report(node);
        }
      },
      NewExpression: (node: TSESTree.NewExpression): void => {
        if (node.callee.type === AST_NODE_TYPES.Identifier && node.callee.name === "RegExp") {
          report(node);
        }
      },
      CallExpression: (node: TSESTree.CallExpression): void => {
        if (node.callee.type === AST_NODE_TYPES.Identifier && node.callee.name === "RegExp") {
          report(node);
          return;
        }
        const method = methodOf(node.callee);
        if (method === undefined) {
          return;
        }
        const stringTest = STRING_TESTS.has(method.name) && readsAnId(method.receiver);
        const membership = MEMBERSHIP_TESTS.has(method.name) && node.arguments.some(readsAnId);
        if (stringTest || membership) {
          report(node);
        }
      },
      BinaryExpression: (node: TSESTree.BinaryExpression): void => {
        if (!EQUALITY.has(node.operator) || node.left.type === AST_NODE_TYPES.PrivateIdentifier) {
          return;
        }
        if ((isOneTextType(services, node.left) && readsAnId(node.right)) || (isOneTextType(services, node.right) && readsAnId(node.left))) {
          report(node);
        }
      },
      SwitchStatement: (node: TSESTree.SwitchStatement): void => {
        if (readsAnId(node.discriminant)) {
          report(node);
        }
      },
    };
  },
};
