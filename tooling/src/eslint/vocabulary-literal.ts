// A string literal that spells a member of a registered closed vocabulary, outside that vocabulary's home, imports the
// member instead (Spine-TypeScript-and-Patterns §3: one importable tuple per axis). The checker decides, never the
// text: a literal is that vocabulary's member only where its slot is typed by the vocabulary, that is where the type it
// is assigned, passed, returned, defaulted to or compared with holds every member (sentinels of its own beside them
// allowed), or two or more members under an annotation written from the vocabulary. The same text in any
// other slot (a log label, a header value, a field an SDK types) is another concept and passes. A collection probe
// (`has`, `get`, `delete`, `includes`, `indexOf`, `lastIndexOf`) is the collection's member slot, and an element-access
// key or the left operand of `in` is the slot of the keys its table names. A type position and a module specifier have
// no slot, so they pass.
//
// A property key in an object literal is judged by the object's contextual type. Under a type that names its keys (a
// total table keyed by the axis, an interface) the key passes: `tsc` checks it against the key union. Under a type that
// takes any string key nothing checks the spelling. Such a bag is the vocabulary's only when the vocabulary's home declares
// its type; there a key that spells a member is written computed from the member map (`[WIRE.x]: …`), so the writer of a
// bag and its reader share one spelling. A bag of any other type (a log record, another vendor's body) shares the text,
// not the concept, and passes; a vendor body we build is typed at its vendor's home, where `tsc` checks its keys. An
// object with no contextual type is a local value whose keys its own readers check, and passes.
//
// TypeScript interns a union by its members, so a subset slot's type cannot tell a narrowed vocabulary from another
// vocabulary spelled alike (`ImageSpelling` holds two of the dialect's members). The slot's declared annotation
// decides: a subset slot is the vocabulary's when its annotation names a type holding every member, reads the member
// map, or is the `typeof` of a constant built from it. An unannotated constant is declared by its initializer, so
// `const kind = warning.adjustment` reaches the property's annotation. A subset slot with no annotation the rule can
// reach (a field a zod schema infers, a value control flow narrowed, a literal type spelled in place) shows no lineage,
// so it passes; `tsc` holds its spelling to the subset.
//
// Each vocabulary is registered by its member map, an object whose properties name the members, at the one file that
// declares it. A tuple-backed axis gets its member map beside the tuple at its home, checked total by
// `MemberMap` from `@orb/kit/strings`.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { isStringIndexed, keysOf, literalValues, probedMemberType, targetOf } from "./literal-types.ts";
import { staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { posixPath } from "./syntax.ts";

/** The registered vocabularies, each at the one file that declares its member map. */
export const VOCABULARY_HOMES = [
  { members: "WIRE", file: "/packages/contracts/src/inference/wires.ts" },
  { members: "WARNING_CODE", file: "/packages/contracts/src/inference/warnings.ts" },
  { members: "DIALECT", file: "/packages/contracts/src/inference/provider-schema.ts" },
  { members: "RERANK_REQUEST", file: "/packages/contracts/src/inference/features.ts" },
  { members: "CHAT_BODY_KEY", file: "/packages/inference/src/contract/wire-vocabulary.ts" },
  { members: "CHAT_WIRE_KEY", file: "/packages/inference/src/contract/wire-vocabulary.ts" },
  { members: "OUTPUT_CAP_FIELD", file: "/packages/contracts/src/inference/features.ts" },
  { members: "EFFORT_SPELLING", file: "/packages/contracts/src/inference/features.ts" },
  { members: "THINKING_OFF_SPELLING", file: "/packages/contracts/src/inference/features.ts" },
  { members: "CHAT_DELTA_KEY", file: "/packages/contracts/src/inference/features.ts" },
  { members: "PLANNED_BODY_KEY", file: "/packages/contracts/src/inference/modelled-knobs.ts" },
] as const;

interface Vocabulary {
  readonly members: string;
  readonly file: string;
  /** Each member's value to its name in the member map. */
  readonly names: ReadonlyMap<string, string>;
  /** The member map's own symbol, which a subset tuple built from its members reads. */
  readonly symbol: ts.Symbol;
}

const EQUALITY = new Set(["===", "!==", "==", "!="]);
/** The operators whose right operand is a default for the left: its slot is the left operand's. */
const DEFAULTING = new Set(["??", "||"]);
// Past this many alias or `typeof` hops the walk stops: a subset names its vocabulary within a hop or two.
const DERIVATION_DEPTH_MAX = 4;

const vocabulariesByProgram = new WeakMap<ts.Program, readonly Vocabulary[]>();

// The member map's names by value, read from the declared type, so a value spelled through another constant or a
// `satisfies` is read as the literal it holds.
function vocabularies(program: ts.Program, checker: ts.TypeChecker): readonly Vocabulary[] {
  const held = vocabulariesByProgram.get(program);
  if (held !== undefined) {
    return held;
  }
  const sources = program.getSourceFiles();
  const found = VOCABULARY_HOMES.flatMap(({ members, file }) => {
    const home = sources.find(({ fileName }) => posixPath(fileName).endsWith(file));
    const declaration = home?.statements
      .filter(ts.isVariableStatement)
      .flatMap((statement) => statement.declarationList.declarations)
      .find((candidate) => ts.isIdentifier(candidate.name) && candidate.name.text === members);
    const symbol = declaration === undefined ? undefined : checker.getSymbolAtLocation(declaration.name);
    if (declaration === undefined || symbol === undefined) {
      return [];
    }
    const names = new Map<string, string>();
    for (const property of checker.getTypeAtLocation(declaration.name).getProperties()) {
      const value = checker.getTypeOfSymbol(property);
      if (value.isStringLiteral()) {
        names.set(value.value, property.getName());
      }
    }
    return [{ members, file, names, symbol }];
  });
  vocabulariesByProgram.set(program, found);
  return found;
}

const holdsEvery = (values: ReadonlySet<string> | undefined, vocabulary: Vocabulary): boolean =>
  values !== undefined && [...vocabulary.names.keys()].every((member) => values.has(member));

// Whether a declared annotation or initializer is written from the vocabulary: it names a type holding every member,
// reads the member map (`[WARNING_CODE.x, WARNING_CODE.y] as const`), or reaches either through a type alias or the
// `typeof` of a constant.
function derivesFrom(checker: ts.TypeChecker, node: ts.Node, vocabulary: Vocabulary, depth: number): boolean {
  if (ts.isTypeReferenceNode(node) && referenceDerives(checker, node, vocabulary, depth)) {
    return true;
  }
  if (ts.isIdentifier(node)) {
    const symbol = checker.getSymbolAtLocation(node);
    const target = symbol === undefined ? undefined : targetOf(checker, symbol);
    if (target === vocabulary.symbol) {
      return true;
    }
    // A tuple spread into another (`[...PLAIN_CHAT_WARNING_CODES, …]`) is read through its own initializer.
    const declaration = target?.valueDeclaration;
    if (depth < DERIVATION_DEPTH_MAX && declaration !== undefined && ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined) {
      return derivesFrom(checker, declaration.initializer, vocabulary, depth + 1);
    }
  }
  if (ts.isTypeQueryNode(node) && depth < DERIVATION_DEPTH_MAX) {
    return queryDerives(checker, node, vocabulary, depth);
  }
  if (ts.isIndexedAccessTypeNode(node) && depth < DERIVATION_DEPTH_MAX && propertyDerives(checker, node, vocabulary, depth)) {
    return true;
  }
  return ts.forEachChild(node, (child) => derivesFrom(checker, child, vocabulary, depth)) === true;
}

// A type reference holding every member, or an alias whose declaration derives from the vocabulary.
function referenceDerives(checker: ts.TypeChecker, node: ts.TypeReferenceNode, vocabulary: Vocabulary, depth: number): boolean {
  if (holdsEvery(literalValues(checker, checker.getTypeFromTypeNode(node)), vocabulary)) {
    return true;
  }
  const symbol = checker.getSymbolAtLocation(node.typeName);
  const aliases = symbol === undefined || depth >= DERIVATION_DEPTH_MAX ? [] : (targetOf(checker, symbol).declarations ?? []);
  return aliases.some((alias) => ts.isTypeAliasDeclaration(alias) && derivesFrom(checker, alias.type, vocabulary, depth + 1));
}

// The `typeof` of a constant whose initializer derives from the vocabulary.
function queryDerives(checker: ts.TypeChecker, node: ts.TypeQueryNode, vocabulary: Vocabulary, depth: number): boolean {
  const symbol = checker.getSymbolAtLocation(ts.isIdentifier(node.exprName) ? node.exprName : node.exprName.right);
  const declaration = symbol === undefined ? undefined : targetOf(checker, symbol).valueDeclaration;
  return (
    declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    declaration.initializer !== undefined &&
    derivesFrom(checker, declaration.initializer, vocabulary, depth + 1)
  );
}

// A property read off a type (`ChatSettingsAdjustedWarning["adjustment"]`) derives when the property's annotation does.
function propertyDerives(checker: ts.TypeChecker, node: ts.IndexedAccessTypeNode, vocabulary: Vocabulary, depth: number): boolean {
  const index = checker.getTypeFromTypeNode(node.indexType);
  const property = index.isStringLiteral() ? checker.getTypeFromTypeNode(node.objectType).getProperty(index.value) : undefined;
  return (property?.declarations ?? []).some((declaration) => {
    const annotation = annotationOf(declaration);
    return annotation !== undefined && derivesFrom(checker, annotation, vocabulary, depth + 1);
  });
}

// The annotation a declaration states its type by, or undefined when it states none.
function annotationOf(declaration: ts.Declaration | undefined): ts.TypeNode | undefined {
  if (
    declaration !== undefined &&
    (ts.isVariableDeclaration(declaration) || ts.isParameter(declaration) || ts.isPropertySignature(declaration) || ts.isPropertyDeclaration(declaration))
  ) {
    return declaration.type;
  }
  return undefined;
}

interface Slot {
  /** The string literals the slot admits, or undefined when it admits any other value. */
  readonly values: ReadonlySet<string> | undefined;
  /** The annotations the slot is declared with: one per member of a union the slot's property belongs to. */
  readonly annotations: readonly ts.TypeNode[];
}

// The collection reads whose first argument is probed against the receiver's members: a set or map key, an array element.
// `reset.d.ts` widens their parameter to `string` (ts-reset), so the parameter names no slot; the receiver's member type does.
const MEMBERSHIP_READS: ReadonlySet<string> = new Set(["has", "get", "delete", "includes", "indexOf", "lastIndexOf"]);

// The annotations of a symbol's declarations. A property read off a union carries each member's declaration.
const annotationsOf = (symbol: ts.Symbol | undefined): readonly ts.TypeNode[] =>
  (symbol?.declarations ?? []).flatMap((declaration) => {
    const annotation = annotationOf(declaration);
    return annotation === undefined ? [] : [annotation];
  });

// A slot is typed by the vocabulary when it holds every member, or two or more members under an annotation written from
// the vocabulary; either may hold sentinels of its own beside them (`PROVIDER_COMPATIBILITY_MODE` beside the drop
// classes). A slot of one member passes even then:
// a generic instantiated at one member (`WireAddress<"agent-sdk">`) reaches an annotation that only mentions the
// vocabulary (`api: ApiOf<W>`), and `tsc` holds the one spelling.
function typedBy(checker: ts.TypeChecker, slot: Slot, vocabulary: Vocabulary, literal: string): boolean {
  const { values } = slot;
  if (values === undefined || holdsEvery(values, vocabulary)) {
    return values !== undefined;
  }
  const subset = vocabulary.names.has(literal) && values.has(literal) && [...values].filter((value) => vocabulary.names.has(value)).length > 1;
  return subset && slot.annotations.some((annotation) => derivesFrom(checker, annotation, vocabulary, 0));
}

const HOME_FILES: readonly string[] = [...new Set(VOCABULARY_HOMES.map(({ file }) => file))];

const declaredAtHome = (symbol: ts.Symbol | undefined): boolean =>
  (symbol?.declarations ?? []).some((declaration) => {
    const file = posixPath(declaration.getSourceFile().fileName);
    return HOME_FILES.some((home) => file.endsWith(home));
  });

// Whether a bag is typed by a type a vocabulary home declares (`type ChatBody = Record<string, unknown>`): only then is a
// key spelled in it a vocabulary word. A bag of any other type (a log record, another vendor's body) shares the text,
// not the concept. The slot's annotation is read, not the bag's type: an alias of `Record` carries `Record`'s alias.
function isVocabularyBag(checker: ts.TypeChecker, bag: ts.Type, annotations: readonly ts.TypeNode[]): boolean {
  const named = annotations.some((annotation) => {
    const symbol = ts.isTypeReferenceNode(annotation) ? checker.getSymbolAtLocation(annotation.typeName) : undefined;
    return symbol !== undefined && declaredAtHome(targetOf(checker, symbol));
  });
  return named || declaredAtHome(bag.getSymbol());
}

const staticLiteral = (key: TSESTree.Expression | TSESTree.PrivateIdentifier): unknown => (key.type === AST_NODE_TYPES.Literal ? key.value : undefined);

/** Refuses a literal spelling of a registered vocabulary member outside the vocabulary's home. */
export const vocabularyLiteralRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const filename = posixPath(context.filename);
    const { program, checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const active = vocabularies(program, checker).filter(({ file }) => !filename.endsWith(file));
    if (active.length === 0) {
      return {};
    }
    // The annotation a value is declared with: a name's declaration, or the property a member read reaches. An
    // unannotated constant (`const kind = warning.adjustment`) is declared by its initializer, so the walk follows it.
    const expressionAnnotations = (expression: ts.Expression, depth: number): readonly ts.TypeNode[] => {
      const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(expression) ? expression.name : expression);
      const target = symbol === undefined ? undefined : targetOf(checker, symbol);
      const annotations = annotationsOf(target);
      const declaration = target?.valueDeclaration;
      if (annotations.length > 0 || depth >= DERIVATION_DEPTH_MAX || declaration === undefined || !ts.isVariableDeclaration(declaration)) {
        return annotations;
      }
      return declaration.initializer === undefined ? [] : expressionAnnotations(declaration.initializer, depth + 1);
    };
    const declaredAnnotations = (node: TSESTree.Node): readonly ts.TypeNode[] => {
      const tsNode = toTs.get(node);
      return ts.isExpression(tsNode) ? expressionAnnotations(tsNode, 0) : [];
    };
    // The annotation the literal's contextual slot is declared with: a typed variable, an object property's signature,
    // a parameter, a function's return type or a `satisfies` type.
    const contextualAnnotations = (literal: ts.Expression): readonly ts.TypeNode[] => {
      const { parent } = literal;
      if ((ts.isVariableDeclaration(parent) || ts.isSatisfiesExpression(parent) || ts.isAsExpression(parent)) && parent.type !== undefined) {
        return [parent.type];
      }
      if (ts.isPropertyAssignment(parent) && ts.isObjectLiteralExpression(parent.parent)) {
        return annotationsOf(checker.getContextualType(parent.parent)?.getProperty(parent.name.getText()));
      }
      if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
        const at = parent.arguments?.indexOf(literal) ?? -1;
        return annotationsOf(checker.getResolvedSignature(parent)?.parameters[at]);
      }
      const returned = ts.isReturnStatement(parent) ? ts.findAncestor(parent, ts.isFunctionLike)?.type : undefined;
      return returned === undefined ? [] : [returned];
    };
    const slotTyped = (type: ts.Type, annotations: readonly ts.TypeNode[]): Slot => ({ values: literalValues(checker, type), annotations });
    const typeOf = (node: TSESTree.Node): ts.Type => checker.getTypeAtLocation(toTs.get(node));
    // The collection a membership read probes with the literal (`seen.has("x")`, `listed.indexOf("x")`), or undefined.
    const probedCollection = (node: TSESTree.Literal): TSESTree.Expression | undefined => {
      const { parent } = node;
      if (parent.type !== AST_NODE_TYPES.CallExpression || parent.arguments[0] !== node || parent.callee.type !== AST_NODE_TYPES.MemberExpression) {
        return undefined;
      }
      const name = staticMemberName(parent.callee);
      return typeof name === "string" && MEMBERSHIP_READS.has(name) ? parent.callee.object : undefined;
    };
    // The slot an operator holds the literal to: the other side of an equality, the switch's discriminant, or the left
    // operand it defaults.
    const operandSlot = (node: TSESTree.Literal): Slot | undefined => {
      const { parent } = node;
      if (parent.type === AST_NODE_TYPES.BinaryExpression && EQUALITY.has(parent.operator)) {
        const other = parent.left === node ? parent.right : parent.left;
        return slotTyped(typeOf(other), declaredAnnotations(other));
      }
      if (parent.type === AST_NODE_TYPES.SwitchCase && parent.test === node) {
        const { discriminant } = parent.parent;
        return slotTyped(typeOf(discriminant), declaredAnnotations(discriminant));
      }
      if (parent.type === AST_NODE_TYPES.LogicalExpression && DEFAULTING.has(parent.operator) && parent.right === node) {
        return slotTyped(typeOf(parent.left), declaredAnnotations(parent.left));
      }
      return undefined;
    };
    // The slot a read holds the literal to: the members of the collection it probes, or the keys of the table it indexes
    // or tests with `in`.
    const readSlot = (node: TSESTree.Literal): Slot | undefined => {
      const { parent } = node;
      const collection = probedCollection(node);
      const member = collection === undefined ? undefined : probedMemberType(checker, typeOf(collection));
      if (collection !== undefined && member !== undefined) {
        return slotTyped(member, declaredAnnotations(collection));
      }
      if (parent.type === AST_NODE_TYPES.MemberExpression && parent.computed && parent.property === node) {
        return { values: keysOf(checker, typeOf(parent.object)), annotations: declaredAnnotations(parent.object) };
      }
      if (parent.type === AST_NODE_TYPES.BinaryExpression && parent.operator === "in" && parent.left === node) {
        return { values: keysOf(checker, typeOf(parent.right)), annotations: declaredAnnotations(parent.right) };
      }
      return undefined;
    };
    // The slot the literal is held to: an operator's, a read's, else its contextual type.
    const slotOf = (node: TSESTree.Literal): Slot | undefined => {
      const held = operandSlot(node) ?? readSlot(node);
      if (held !== undefined) {
        return held;
      }
      const tsNode = toTs.get(node);
      const type = checker.getContextualType(tsNode);
      return type === undefined ? undefined : slotTyped(type, contextualAnnotations(tsNode));
    };
    const report = (node: TSESTree.Node, vocabulary: Vocabulary, literal: string): void =>
      context.report({
        node,
        message: `Import the vocabulary member ${vocabulary.members}.${vocabulary.names.get(literal) ?? literal} instead of spelling "${literal}" (Spine-TypeScript-and-Patterns §3).`,
      });
    return {
      "ObjectExpression > Property[computed=false]": (node: TSESTree.Property): void => {
        const { key } = node;
        const name = key.type === AST_NODE_TYPES.Identifier ? key.name : staticLiteral(key);
        const vocabulary = typeof name === "string" ? active.find(({ names }) => names.has(name)) : undefined;
        if (typeof name !== "string" || vocabulary === undefined || node.parent.type !== AST_NODE_TYPES.ObjectExpression) {
          return;
        }
        const bag = toTs.get(node.parent);
        const contextual = checker.getContextualType(bag);
        if (contextual !== undefined && isStringIndexed(checker, contextual) && isVocabularyBag(checker, contextual, contextualAnnotations(bag))) {
          report(key, vocabulary, name);
        }
      },
      Literal: (node: TSESTree.Literal): void => {
        const literal = node.value;
        if (typeof literal !== "string" || (node.parent.type === AST_NODE_TYPES.Property && node.parent.key === node && !node.parent.computed)) {
          return;
        }
        const candidates = active.filter(({ names }) => names.has(literal));
        if (candidates.length === 0) {
          return;
        }
        const slot = slotOf(node);
        const vocabulary = slot === undefined ? undefined : candidates.find((candidate) => typedBy(checker, slot, candidate, literal));
        if (vocabulary !== undefined) {
          report(node, vocabulary, literal);
        }
      },
    };
  },
};
