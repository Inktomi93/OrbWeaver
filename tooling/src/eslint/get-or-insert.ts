// A read-or-insert on a Map or WeakMap is `map.getOrInsert(key, value)` or `map.getOrInsertComputed(key, build)`. The rule
// refuses the hand-rolled spellings: `if (!map.has(key)) { …; map.set(key, value); }`, `let v = map.get(key); if (v ===
// undefined) { …; map.set(key, v); }`, `const v = map.get(key) ?? value; map.set(key, v);` and `map.get(key) ?? (map.set(key,
// value), value)`, when the checker gives the receiver `getOrInsertComputed`. A block that would change meaning inside a
// callback stays: one that awaits or yields, returns or jumps out, touches the map before its insert, or does more after it.
// The `get` spelling also stays when the map may hold `undefined`, since a stored `undefined` reads as absent there, and
// a `??` spelling when it may hold `null` too. A generic value type may hold whatever its constraint allows, so an
// unconstrained type parameter, or one whose constraint admits `undefined`, stays. The sequence spelling stores and
// returns one value only when both are the same binding or the same primitive literal: two `[]` are two arrays.
// eslint.config.ts mounts it only on Node-only code: the client's browser floor lacks the method.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const MESSAGE =
  "A hand-rolled read-or-insert on a map: call `getOrInsert(key, value)` for a ready value or `getOrInsertComputed(key, () => value)` for one to build.";

const INSERT_METHOD = "getOrInsertComputed";

// A stored value of one of these may be `undefined`, or may not be known not to be; `??` reads `null` as absent too.
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const MAY_BE_UNDEFINED = ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Any | ts.TypeFlags.Unknown;
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const MAY_BE_NULLISH = MAY_BE_UNDEFINED | ts.TypeFlags.Null;

// A non-optional call of `name` on a receiver, with its receiver and arguments.
interface MapCall {
  readonly receiver: TSESTree.Expression;
  readonly args: readonly TSESTree.CallExpressionArgument[];
}

function callOf(node: TSESTree.Node | null | undefined, name: string): MapCall | undefined {
  if (node?.type !== AST_NODE_TYPES.CallExpression || node.optional || node.callee.type !== AST_NODE_TYPES.MemberExpression || node.callee.optional) {
    return;
  }
  return staticMemberName(node.callee) === name ? { receiver: node.callee.object, args: node.arguments } : undefined;
}

const statementsOf = (node: TSESTree.Statement): readonly TSESTree.Statement[] => (node.type === AST_NODE_TYPES.BlockStatement ? node.body : [node]);

const expressionOf = (node: TSESTree.Node | undefined): TSESTree.Expression | undefined =>
  node?.type === AST_NODE_TYPES.ExpressionStatement ? node.expression : undefined;

// The statement list a statement sits in, so the statement before it can be read.
function siblingsOf(node: TSESTree.Node): readonly TSESTree.Node[] {
  const { parent } = node;
  if (parent?.type === AST_NODE_TYPES.BlockStatement || parent?.type === AST_NODE_TYPES.Program) {
    return parent.body;
  }
  return parent?.type === AST_NODE_TYPES.SwitchCase ? parent.consequent : [];
}

const isUndefined = (node: TSESTree.Node): boolean => node.type === AST_NODE_TYPES.Identifier && node.name === "undefined";

// Whether two evaluations of an expression's text are one value: a binding's name, or a primitive literal.
const oneValue = (node: TSESTree.Node): boolean =>
  node.type === AST_NODE_TYPES.Identifier || (node.type === AST_NODE_TYPES.Literal && !(node.value instanceof RegExp));

const FUNCTION_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
  ts.SyntaxKind.ClassDeclaration,
  ts.SyntaxKind.ClassExpression,
]);
// What changes meaning once the statements move into the insert's callback, outside any nested function.
const OUTER_FLOW_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.AwaitExpression,
  ts.SyntaxKind.YieldExpression,
  ts.SyntaxKind.ReturnStatement,
  ts.SyntaxKind.BreakStatement,
  ts.SyntaxKind.ContinueStatement,
]);

/** Refuses a hand-rolled read-or-insert on a map that has `getOrInsert`. */
export const preferGetOrInsertRule: OrbRule = {
  meta: { type: "suggestion", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const text = (node: TSESTree.Node): string => context.sourceCode.getText(node);
    const insertable = (receiver: TSESTree.Expression): boolean =>
      checker.getApparentType(checker.getTypeAtLocation(toTs.get(receiver))).getProperty(INSERT_METHOD) !== undefined;
    // Whether a type may carry one of `flags`; a generic part carries what its constraint allows, and an unconstrained
    // one may carry anything.
    const carries = (type: ts.Type, flags: ts.TypeFlags): boolean =>
      (type.isUnion() ? type.types : [type]).some((part) => {
        // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
        if ((part.flags & ts.TypeFlags.Instantiable) !== 0) {
          const constraint = checker.getBaseConstraintOfType(part);
          return constraint === undefined || constraint === part || carries(constraint, flags);
        }
        // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
        return (part.flags & flags) !== 0;
      });
    // Whether the value a `set` call stores may carry one of `flags`, from the signature the checker resolved for it.
    const stores = (set: TSESTree.CallExpression, flags: ts.TypeFlags): boolean => {
      const value = checker.getResolvedSignature(toTs.get(set))?.parameters[1];
      return value === undefined || carries(checker.getTypeOfSymbol(value), flags);
    };
    // Whether statements or a default can run inside the insert's callback unchanged: no await, yield or jump out, and no
    // mention of the map, whose state the insert reads.
    const movable = (statements: readonly TSESTree.Node[], map: string): boolean => {
      let fits = true;
      const visit = (node: ts.Node, nested: boolean): void => {
        if (!fits) {
          return;
        }
        if ((!nested && OUTER_FLOW_KINDS.has(node.kind)) || node.getText() === map) {
          fits = false;
          return;
        }
        const inner = nested || FUNCTION_KINDS.has(node.kind);
        ts.forEachChild(node, (child) => visit(child, inner));
      };
      for (const statement of statements) {
        visit(toTs.get(statement), false);
      }
      return fits;
    };
    // The `set(key, value)` a block ends with, when the block's other statements can move into a callback.
    const endingSet = (block: TSESTree.Statement, map: string, key: string): TSESTree.CallExpression | undefined => {
      const statements = statementsOf(block);
      const last = expressionOf(statements.at(-1));
      const set = callOf(last, "set");
      const [setKey] = set?.args ?? [];
      return last?.type === AST_NODE_TYPES.CallExpression &&
        set !== undefined &&
        text(set.receiver) === map &&
        setKey !== undefined &&
        text(setKey) === key &&
        movable(statements.slice(0, -1), map)
        ? last
        : undefined;
    };
    // `let v = map.get(key);` just before `node`, for the variable `name`.
    const priorGet = (node: TSESTree.Node, name: string): MapCall | undefined => {
      const siblings = siblingsOf(node);
      const before = siblings[siblings.indexOf(node) - 1];
      if (before?.type !== AST_NODE_TYPES.VariableDeclaration || before.declarations.length !== 1) {
        return;
      }
      const [declarator] = before.declarations;
      return declarator.id.type === AST_NODE_TYPES.Identifier && declarator.id.name === name ? callOf(declarator.init, "get") : undefined;
    };
    // `if (!map.has(key)) { …; map.set(key, value); }`
    const hasThenSet = (node: TSESTree.IfStatement, test: TSESTree.UnaryExpression): boolean => {
      const has = test.operator === "!" ? callOf(test.argument, "has") : undefined;
      const [key] = has?.args ?? [];
      return has !== undefined && key !== undefined && endingSet(node.consequent, text(has.receiver), text(key)) !== undefined && insertable(has.receiver);
    };
    // `let v = map.get(key); if (v === undefined) { …; map.set(key, v); }`
    const getThenSet = (node: TSESTree.IfStatement, test: TSESTree.BinaryExpression): boolean => {
      const variable = isUndefined(test.right) ? test.left : test.right;
      if (test.operator !== "===" || !(isUndefined(test.left) || isUndefined(test.right)) || variable.type !== AST_NODE_TYPES.Identifier) {
        return false;
      }
      const get = priorGet(node, variable.name);
      const [key] = get?.args ?? [];
      const set = get === undefined || key === undefined ? undefined : endingSet(node.consequent, text(get.receiver), text(key));
      const [, stored] = set?.arguments ?? [];
      return (
        get !== undefined &&
        set !== undefined &&
        stored !== undefined &&
        text(stored) === variable.name &&
        insertable(get.receiver) &&
        !stores(set, MAY_BE_UNDEFINED)
      );
    };
    const report = (node: TSESTree.Node): void => context.report({ node, message: MESSAGE });

    return {
      IfStatement: (node: TSESTree.IfStatement): void => {
        const { test } = node;
        if (
          node.alternate === null &&
          ((test.type === AST_NODE_TYPES.UnaryExpression && hasThenSet(node, test)) ||
            (test.type === AST_NODE_TYPES.BinaryExpression && getThenSet(node, test)))
        ) {
          report(node);
        }
      },
      // `const v = map.get(key) ?? value;` followed by `map.set(key, v);`.
      VariableDeclaration: (node: TSESTree.VariableDeclaration): void => {
        const [declarator, ...more] = node.declarations;
        const init = declarator.init;
        if (more.length > 0 || declarator.id.type !== AST_NODE_TYPES.Identifier || init?.type !== AST_NODE_TYPES.LogicalExpression || init.operator !== "??") {
          return;
        }
        const get = callOf(init.left, "get");
        const [getKey] = get?.args ?? [];
        const siblings = siblingsOf(node);
        const setCall = expressionOf(siblings[siblings.indexOf(node) + 1]);
        const set = callOf(setCall, "set");
        const [setKey, stored] = set?.args ?? [];
        if (
          setCall?.type === AST_NODE_TYPES.CallExpression &&
          get !== undefined &&
          getKey !== undefined &&
          set !== undefined &&
          text(set.receiver) === text(get.receiver) &&
          setKey !== undefined &&
          text(setKey) === text(getKey) &&
          stored !== undefined &&
          text(stored) === declarator.id.name &&
          movable([init.right], text(get.receiver)) &&
          insertable(get.receiver) &&
          !stores(setCall, MAY_BE_NULLISH)
        ) {
          report(node);
        }
      },
      // `map.get(key) ?? (map.set(key, value), value)`.
      LogicalExpression: (node: TSESTree.LogicalExpression): void => {
        if (node.operator !== "??" || node.right.type !== AST_NODE_TYPES.SequenceExpression) {
          return;
        }
        const get = callOf(node.left, "get");
        const [first, last, ...more] = node.right.expressions;
        const set = callOf(first, "set");
        const [getKey] = get?.args ?? [];
        const [setKey, stored] = set?.args ?? [];
        if (
          more.length === 0 &&
          get !== undefined &&
          set !== undefined &&
          last !== undefined &&
          getKey !== undefined &&
          setKey !== undefined &&
          stored !== undefined &&
          text(set.receiver) === text(get.receiver) &&
          text(setKey) === text(getKey) &&
          text(stored) === text(last) &&
          oneValue(last) &&
          first?.type === AST_NODE_TYPES.CallExpression &&
          movable([last], text(get.receiver)) &&
          insertable(get.receiver) &&
          !stores(first, MAY_BE_NULLISH)
        ) {
          report(node);
        }
      },
    };
  },
};
