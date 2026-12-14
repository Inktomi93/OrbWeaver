// Two reads of a role call's result that tsc accepts and that lose what the result says, each judged by the checker's
// type, never by a spelling, so an aliased import, a local alias or a destructure is judged the same as the plain form.
// A cast to a resolution (`Resolved<task>`, or an outcome that carries one) names a task kind the resolve never
// checked; `resolve<T>` returns the kind its task names. A one-input batch's item read at a fixed position or by
// destructure skips the one read that tells an empty reply from text (`soleReplyOf` in
// `packages/inference/src/roles/sole-item.ts`).

import { join } from "node:path";
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

// The resolution's own fields are declared here, so every alias, import rename and instantiation of it carries them.
const RESOLUTION_FILE = "/packages/inference/src/contract/resolved.ts";
const RESOLUTION_FIELDS = ["task", "ownerId"] as const;
const OUTCOME_FIELD = "resolved";
// The batch item type, exported by name from its contracts module.
const BATCH_ITEM_MODULE = "packages/contracts/src/providers/index.ts";
const BATCH_ITEM_TYPE = "SummarizeResultItem";
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const UNTYPED = ts.TypeFlags.Any | ts.TypeFlags.Unknown;

const members = (type: ts.Type): readonly ts.Type[] => (type.isUnion() ? type.types : [type]);

// The compiler spells every file name with forward slashes, on Windows too.
const declaredIn = (symbol: ts.Symbol | undefined, file: string): boolean =>
  symbol?.getDeclarations()?.some((declaration) => declaration.getSourceFile().fileName.endsWith(file)) === true;

/** Refuses a cast whose target type is a resolution or an outcome that carries one. */
export const noResolutionCastRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const isResolution = (type: ts.Type): boolean =>
      members(type).some((member) => RESOLUTION_FIELDS.every((field) => declaredIn(member.getProperty(field), RESOLUTION_FILE)));
    const carriesResolution = (type: ts.Type, at: ts.Node): boolean =>
      isResolution(type) ||
      members(type).some((member) => {
        const outcome = member.getProperty(OUTCOME_FIELD);
        return outcome !== undefined && isResolution(checker.getTypeOfSymbolAtLocation(outcome, at));
      });
    const judge = (node: TSESTree.TSAsExpression | TSESTree.TSTypeAssertion): void => {
      // A cast expression's type is its target type.
      const cast = toTs.get(node);
      if (carriesResolution(checker.getTypeAtLocation(cast), cast)) {
        context.report({
          node,
          message: "Resolve with the task you need and read its typed `resolved`; a cast to a resolution hides a wrong task kind from tsc.",
        });
      }
    };
    return { TSAsExpression: judge, TSTypeAssertion: judge };
  },
};

/** Refuses a fixed-position index or `.at` read, or an array destructure, of a summarize or structured batch's items. */
export const soleItemReadRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { program, checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const module = program.getSourceFile(join(context.cwd, BATCH_ITEM_MODULE));
    const moduleSymbol = module === undefined ? undefined : checker.getSymbolAtLocation(module);
    const itemSymbol = moduleSymbol === undefined ? undefined : checker.getExportsOfModule(moduleSymbol).find((symbol) => symbol.getName() === BATCH_ITEM_TYPE);
    // A program that never reads the contracts batch shape holds no batch to misread.
    if (itemSymbol === undefined) {
      return {};
    }
    const item = checker.getDeclaredTypeOfSymbol(itemSymbol);
    const isBatchItems = (type: ts.Type): boolean =>
      members(type).some((member) => {
        const element = checker.isArrayLikeType(member) ? checker.getIndexTypeOfType(member, ts.IndexKind.Number) : undefined;
        // An untyped element (an event's `any[]` arguments) is assignable both ways to anything, so it names no batch.
        // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
        const untyped = element !== undefined && (element.flags & UNTYPED) !== 0;
        return element !== undefined && !untyped && checker.isTypeAssignableTo(element, item) && checker.isTypeAssignableTo(item, element);
      });
    const judge = (node: TSESTree.Node, receiver: TSESTree.Node): void => {
      if (isBatchItems(checker.getTypeAtLocation(toTs.get(receiver)))) {
        context.report({
          node,
          message: "Read a one-input batch's reply with soleReplyOf or soleItemText from @orb/inference, which tell an empty reply from an answered one.",
        });
      }
    };
    // A position the source fixes: any index the checker types as one number (`0`, `-1`, a `const`), or the last index
    // (`items.length - 1`). A one-input batch holds one item, so each reads that item past its door. A loop index is a
    // `number` and passes.
    const isFixed = (node: TSESTree.Node | undefined): boolean => {
      if (node === undefined || node.type === AST_NODE_TYPES.SpreadElement) {
        return false;
      }
      const lastIndex =
        node.type === AST_NODE_TYPES.BinaryExpression &&
        node.operator === "-" &&
        node.left.type === AST_NODE_TYPES.MemberExpression &&
        staticMemberName(node.left) === "length";
      return lastIndex || checker.getTypeAtLocation(toTs.get(node)).isNumberLiteral();
    };
    return {
      MemberExpression: (node: TSESTree.MemberExpression): void => {
        if (node.computed && isFixed(node.property)) {
          judge(node, node.object);
        }
      },
      CallExpression: (node: TSESTree.CallExpression): void => {
        if (node.callee.type === AST_NODE_TYPES.MemberExpression && staticMemberName(node.callee) === "at" && isFixed(node.arguments[0])) {
          judge(node, node.callee.object);
        }
      },
      VariableDeclarator: (node: TSESTree.VariableDeclarator): void => {
        if (node.id.type === AST_NODE_TYPES.ArrayPattern && node.init !== null) {
          judge(node, node.init);
        }
      },
      AssignmentExpression: (node: TSESTree.AssignmentExpression): void => {
        if (node.left.type === AST_NODE_TYPES.ArrayPattern) {
          judge(node, node.right);
        }
      },
    };
  },
};
