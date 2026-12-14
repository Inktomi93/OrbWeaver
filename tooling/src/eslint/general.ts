import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES, AST_TOKEN_TYPES, TSESLint } from "@typescript-eslint/utils";
import type { Linter } from "eslint";
import { staticKeyName, staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const COMMENTED_CODE = /^\s*(?:import|export|const|let|var|function|class|interface|type|return|if|for|while|switch|throw|await)\b.*[;{}]\s*$/u;
const BLOCK_CODE =
  /^\s*(?:(?:const|let|var|type|interface|class|function)\s+[$\w]+(?:\s*[:=({]|\s+extends\b)|(?:if|for|while|switch)\s*\(|(?:return|throw|await|import|export)\s+\S).*[;{}]\s*$/u;

export const commentedCodeRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    return {
      Program: () => {
        for (const comment of context.sourceCode.getAllComments()) {
          if (
            (comment.type === AST_TOKEN_TYPES.Line && COMMENTED_CODE.test(comment.value)) ||
            (comment.type === AST_TOKEN_TYPES.Block && !comment.value.startsWith("*") && comment.value.split("\n").some((line) => BLOCK_CODE.test(line)))
          ) {
            context.report({
              loc: comment.loc,
              message: "Commented-out code; delete it (git history keeps it). Comments are for prose, not parked code (.claude/rules/comments.md).",
            });
          }
        }
      },
    };
  },
};

// ESLint's own directive grammar: the label is the first word, and the reason follows a run of two or more dashes
// with whitespace on both sides. A line comment is a directive only for the two line-scoped labels.
const DISABLE_LABELS = new Set(["eslint-disable", "eslint-disable-line", "eslint-disable-next-line"]);
const LINE_DISABLE_LABELS = new Set(["eslint-disable-line", "eslint-disable-next-line"]);
const DIRECTIVE_LABEL = /^\s*(?<label>eslint-[a-z-]+)(?:\s|$)/u;
const DIRECTIVE_REASON = /\s-{2,}\s(?<reason>[\s\S]*)$/u;
/** The shortest reason that can name what the suppression hides, matching the `ts-expect-error` floor in `eslint.config.ts`. */
const MIN_DIRECTIVE_REASON = 10;
const LETTER = /\p{L}/u;
// Biome's suppression grammar: the label and its rule categories, then the reason after the first `: `.
const BIOME_DIRECTIVE = /^\s*(?<label>biome-ignore(?:-all|-start|-end)?)\b[^:]*(?::(?<reason>[\s\S]*))?$/u;
// TypeScript's: the reason is whatever follows the directive, after an optional `:` or `--`.
const TS_DIRECTIVE = /^\s*(?<label>@ts-expect-error)\s*(?::|-{2,})?\s*(?<reason>[\s\S]*)$/u;
// A `biome-ignore-end` closes a range its `-start` already explained.
const REASONLESS_LABELS = new Set(["biome-ignore-end"]);

function judgedDirective(comment: TSESTree.Comment): { readonly label: string; readonly reason: string } | undefined {
  const squash = (text: string | undefined): string => (text ?? "").replaceAll(/\s+/gu, " ").trim();
  const eslint = DIRECTIVE_LABEL.exec(comment.value)?.groups?.["label"];
  if (eslint !== undefined) {
    return (comment.type === AST_TOKEN_TYPES.Block ? DISABLE_LABELS : LINE_DISABLE_LABELS).has(eslint)
      ? { label: eslint, reason: squash(DIRECTIVE_REASON.exec(comment.value)?.groups?.["reason"]) }
      : undefined;
  }
  const other = BIOME_DIRECTIVE.exec(comment.value)?.groups ?? TS_DIRECTIVE.exec(comment.value)?.groups;
  const label = other?.["label"];
  return label === undefined || REASONLESS_LABELS.has(label) ? undefined : { label, reason: squash(other?.["reason"]) };
}

/** The rule's id in the plugin `eslint.config.ts` registers as `orb`; the processor re-reports under it. */
const DIRECTIVE_REASON_RULE_ID = "orb/disable-directive-reason";

// ESLint applies every disable directive to every rule's report, this rule's included, so a blanket
// `/* eslint-disable */` or a directive that names this rule would suppress the report about itself; a report placed
// before the directive cannot help, since a directive at the file's first position covers the whole file. ESLint hands a
// processor's postprocess every message with its `suppressions` still attached and drops the suppressed ones after it,
// so `directiveReasonProcessor` clears the suppressions on this rule's messages: no directive can hide a directive that
// gives no reason. The processor holds no state, so a cached or a concurrent run reads the same messages.
export const disableDirectiveReasonRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    return {
      Program: () => {
        for (const comment of context.sourceCode.getAllComments()) {
          const judged = judgedDirective(comment);
          if (judged === undefined) {
            continue;
          }
          const { label, reason } = judged;
          if (reason.length < MIN_DIRECTIVE_REASON || !LETTER.test(reason)) {
            context.report({
              loc: comment.loc,
              message: `A ${label} directive states why (after \` -- \` for ESLint, \`: \` for Biome): the finding it hides and why the code stays as written. Fix the finding instead where you can.`,
            });
          }
        }
      },
    };
  },
};

/** Hands each file through whole, and keeps every `orb/disable-directive-reason` finding a directive would suppress. */
export const directiveReasonProcessor: Linter.Processor = {
  meta: { name: "directive-reason" },
  supportsAutofix: true,
  preprocess: (text: string): string[] => [text],
  postprocess: (messages: Linter.LintMessage[][]): Linter.LintMessage[] =>
    messages.flat().map((message) => {
      if (message.ruleId !== DIRECTIVE_REASON_RULE_ID || !("suppressions" in message)) {
        return message;
      }
      const { suppressions: _suppressed, ...kept } = message;
      return kept;
    }),
};

const SINGLE_REPLICA_ANNOTATION = "ASSUMES(single-replica)";

const STATE_CONSTRUCTORS = new Set(["Map", "Set", "WeakMap", "WeakSet"]);

const ARRAY_MUTATORS = new Set(["push", "shift", "splice", "unshift"]);

// A table declared through a read-only view: the type refuses every write, so it holds no per-process state.
const READONLY_VIEWS = new Set(["ReadonlyMap", "ReadonlySet"]);

const declaredReadonly = (declarator: TSESTree.VariableDeclarator): boolean => {
  const annotation = declarator.id.typeAnnotation?.typeAnnotation;
  return (
    annotation?.type === AST_NODE_TYPES.TSTypeReference &&
    annotation.typeName.type === AST_NODE_TYPES.Identifier &&
    READONLY_VIEWS.has(annotation.typeName.name)
  );
};

function singleReplicaConstruction(init: TSESTree.NewExpression, classes: ReadonlyMap<string, TSESTree.ClassDeclaration>): string {
  if (init.callee.type !== AST_NODE_TYPES.Identifier) {
    return "";
  }
  const name = init.callee.name;
  if (STATE_CONSTRUCTORS.has(name)) {
    const seededByLiteral = init.arguments.length === 1 && (init.arguments[0] as TSESTree.CallExpressionArgument).type === AST_NODE_TYPES.ArrayExpression;
    return seededByLiteral ? "" : `a \`new ${name}()\``;
  }
  const mutable = classes
    .get(name)
    ?.body.body.some((member) => (member.type === AST_NODE_TYPES.PropertyDefinition || member.type === AST_NODE_TYPES.AccessorProperty) && !member.readonly);
  return mutable === true ? `an instance of the locally-declared class \`${name}\` with a non-readonly field` : "";
}

export const assumesSingleReplicaRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const sourceCode = context.sourceCode;
    const isMutated = (declarator: TSESTree.VariableDeclarator) =>
      sourceCode
        .getDeclaredVariables(declarator)
        .flatMap(({ references }) => references)
        .some(({ identifier }) => {
          const member = identifier.parent;
          return (
            member.type === AST_NODE_TYPES.MemberExpression &&
            member.object === identifier &&
            !member.computed &&
            ARRAY_MUTATORS.has((member.property as TSESTree.Identifier).name) &&
            member.parent.type === AST_NODE_TYPES.CallExpression &&
            member.parent.callee === member
          );
        });
    const detailOf = (declarator: TSESTree.VariableDeclarator, classes: ReadonlyMap<string, TSESTree.ClassDeclaration>) => {
      const init = declarator.init;
      if (init?.type === AST_NODE_TYPES.ArrayExpression) {
        return isMutated(declarator) ? "an array accumulator mutated via push/shift/splice/unshift" : "";
      }
      return init?.type === AST_NODE_TYPES.NewExpression && !declaredReadonly(declarator) ? singleReplicaConstruction(init, classes) : "";
    };
    return {
      Program: (program: TSESTree.Program) => {
        // The annotation exempts the declaration it sits directly above, so one comment never covers the rest of the file.
        const annotated = (statement: TSESTree.Node): boolean => {
          const after = sourceCode.getTokenBefore(statement)?.range[1] ?? 0;
          return sourceCode
            .getAllComments()
            .some(({ range, value }) => range[0] >= after && range[1] <= statement.range[0] && value.includes(SINGLE_REPLICA_ANNOTATION));
        };
        const declarationOf = (statement: TSESTree.ProgramStatement) =>
          statement.type === AST_NODE_TYPES.ExportNamedDeclaration || statement.type === AST_NODE_TYPES.ExportDefaultDeclaration
            ? statement.declaration
            : statement;
        const statements = program.body.map(declarationOf);
        const classes = new Map(
          statements
            .filter((s): s is TSESTree.ClassDeclaration & { id: TSESTree.Identifier } => s?.type === AST_NODE_TYPES.ClassDeclaration && s.id !== null)
            .map((s) => [s.id.name, s]),
        );
        const declarators = program.body
          .filter((statement) => !annotated(statement))
          .map(declarationOf)
          .flatMap((statement) => (statement?.type === AST_NODE_TYPES.VariableDeclaration ? statement.declarations : []));
        for (const declarator of declarators) {
          const detail = detailOf(declarator, classes);
          if (detail !== "") {
            const id = declarator.id;
            // An annotated identifier's range includes `: Type`; the bare name is the position that carries the finding.
            const loc =
              id.type === AST_NODE_TYPES.Identifier
                ? { start: id.loc.start, end: { line: id.loc.start.line, column: id.loc.start.column + id.name.length } }
                : id.loc;
            context.report({
              loc,
              message: `Module-scope mutable per-process state (${detail}); annotate the declaration with an ASSUMES(single-replica) comment directly above it, naming a DB-backed replacement seam, or move the state out of module scope.`,
            });
          }
        }
      },
    };
  },
};

export function lexicalVariable(context: OrbRuleContext, identifier: TSESTree.Identifier | TSESTree.JSXIdentifier): TSESLint.Scope.Variable | undefined {
  let variable: TSESLint.Scope.Variable | undefined;
  for (let scope: TSESLint.Scope.Scope | null = context.sourceCode.getScope(identifier); scope !== null; scope = scope.upper) {
    variable = scope.set.get(identifier.name);
    if (variable !== undefined) {
      break;
    }
  }
  return variable;
}

const SIDE_GEN_KNOBS = new Set(["temperature", "maxOutputTokens", "topP"]);

const SIDE_GEN_SHARED_KNOB = "maxTokens";

const SIDE_GEN_MESSAGE =
  "Hardcoded side-gen sampling value: resolve the posture through resolveSideGenSampling and SIDE_GEN_POSTURES from @orb/contracts/preset; a buried constant is a value the user's preset params can never override.";

function authoredNumber(context: OrbRuleContext, node: TSESTree.Node, hops = 4): boolean {
  if (node.type === AST_NODE_TYPES.Literal) {
    return typeof node.value === "number";
  }
  if (node.type === AST_NODE_TYPES.UnaryExpression && (node.operator === "-" || node.operator === "+")) {
    return authoredNumber(context, node.argument, hops);
  }
  if (node.type !== AST_NODE_TYPES.Identifier || hops === 0) {
    return false;
  }
  const definition = lexicalVariable(context, node)?.defs[0];
  return (
    definition?.type === TSESLint.Scope.DefinitionType.Variable &&
    definition.parent.kind === "const" &&
    definition.node.init !== null &&
    authoredNumber(context, definition.node.init, hops - 1)
  );
}

export const sideGenSamplingRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    return {
      "ObjectExpression > Property[kind='init']"(property: TSESTree.Property): void {
        const name = staticKeyName(context, property);
        const knob =
          SIDE_GEN_KNOBS.has(name as string) ||
          (name === SIDE_GEN_SHARED_KNOB &&
            property.parent.properties.some(
              (sibling) => sibling.type === AST_NODE_TYPES.Property && SIDE_GEN_KNOBS.has(staticKeyName(context, sibling) as string),
            ));
        if (knob && authoredNumber(context, property.value)) {
          context.report({ node: property.key, message: SIDE_GEN_MESSAGE });
        }
      },
    };
  },
};

export function singleInitializer(context: OrbRuleContext, identifier: TSESTree.Node): TSESTree.Expression | undefined {
  const variable = identifier.type === AST_NODE_TYPES.Identifier ? lexicalVariable(context, identifier) : undefined;
  const [definition] = variable?.defs ?? [];
  const declarator = variable?.defs.length === 1 && definition?.type === TSESLint.Scope.DefinitionType.Variable ? definition.node : undefined;
  const unwritten = variable?.references.every((reference) => !reference.isWrite() || reference.init === true) === true;
  return declarator?.id.type === AST_NODE_TYPES.Identifier && declarator.init !== null && unwritten ? declarator.init : undefined;
}

const JSON_METHOD = "json";

const TEXT_METHOD = "text";

const THEN_METHOD = "then";

const PARSE_METHOD = "parse";

function keepsUnknown(type: TSESTree.TypeNode): boolean {
  if (type.type === AST_NODE_TYPES.TSUnknownKeyword) {
    return true;
  }
  if (type.type === AST_NODE_TYPES.TSTypeReference) {
    const params = type.typeArguments?.params ?? [];
    return params.length === 1 && keepsUnknown(params[0] as TSESTree.TypeNode);
  }
  return (
    type.type === AST_NODE_TYPES.TSTypeLiteral &&
    type.members.every(
      (member) =>
        member.type === AST_NODE_TYPES.TSPropertySignature && member.typeAnnotation !== undefined && keepsUnknown(member.typeAnnotation.typeAnnotation),
    )
  );
}

function unwrapBody(node: TSESTree.Node): TSESTree.Node {
  let current = node;
  while (true) {
    if (current.type === AST_NODE_TYPES.AwaitExpression) {
      current = current.argument;
    } else if (current.type === AST_NODE_TYPES.ChainExpression) {
      current = current.expression;
    } else if (
      (current.type === AST_NODE_TYPES.TSAsExpression || current.type === AST_NODE_TYPES.TSSatisfiesExpression) &&
      keepsUnknown(current.typeAnnotation)
    ) {
      current = current.expression;
    } else {
      return current;
    }
  }
}

export const wireJsonRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const bodyExpression = (node: TSESTree.Node) => {
      const current = unwrapBody(node);
      const initializer = singleInitializer(context, current);
      return initializer === undefined ? current : unwrapBody(initializer);
    };
    // `<x>.<method>()` with no arguments: the method's name node.
    const bodyRead = (node: TSESTree.Node, method: string) => {
      const callee = node.type === AST_NODE_TYPES.CallExpression ? node.callee : undefined;
      return callee !== undefined && (node as TSESTree.CallExpression).arguments.length === 0 && staticMemberName(callee) === method
        ? (callee as TSESTree.MemberExpression).property
        : undefined;
    };
    // The value a `.then` callback resolves to: its expression body, or its block's final `return`.
    const callbackResult = (callback: TSESTree.CallExpressionArgument | undefined) => {
      if (callback?.type !== AST_NODE_TYPES.ArrowFunctionExpression && callback?.type !== AST_NODE_TYPES.FunctionExpression) {
        return;
      }
      if (callback.body.type !== AST_NODE_TYPES.BlockStatement) {
        return callback.body;
      }
      const last = callback.body.body.at(-1);
      return last?.type === AST_NODE_TYPES.ReturnStatement ? (last.argument ?? undefined) : undefined;
    };
    const bodyReadUnder = (operand: TSESTree.Node) => {
      const current = bodyExpression(operand);
      const json = bodyRead(current, JSON_METHOD);
      if (json !== undefined || current.type !== AST_NODE_TYPES.CallExpression) {
        return json;
      }
      const name = staticMemberName(current.callee);
      const [first] = current.arguments;
      if (name === THEN_METHOD) {
        const result = callbackResult(first);
        return result === undefined ? undefined : bodyRead(bodyExpression(result), JSON_METHOD);
      }
      const parsesText =
        name === PARSE_METHOD &&
        (current.callee as TSESTree.MemberExpression).object.type === AST_NODE_TYPES.Identifier &&
        ((current.callee as TSESTree.MemberExpression).object as TSESTree.Identifier).name === "JSON" &&
        first !== undefined;
      return parsesText && bodyRead(bodyExpression(first), TEXT_METHOD) !== undefined ? (current.callee as TSESTree.MemberExpression).property : undefined;
    };
    // An annotated binding trusts the body as a cast does: `res.json()` is typed `any`, so the annotation is never checked.
    const judge = (type: TSESTree.TypeNode, value: TSESTree.Node) => {
      if (keepsUnknown(type)) {
        return;
      }
      const name = bodyReadUnder(value);
      if (name !== undefined) {
        context.report({
          node: name,
          message:
            "A response body is cast instead of parsed: `.json()` returns unknown and the cast trusts a shape the peer can change without the consumer compiling differently. Parse it with the boundary's canonical schema (`schema.parse(await res.json())`).",
        });
      }
    };
    const check = (cast: TSESTree.TSAsExpression | TSESTree.TSSatisfiesExpression | TSESTree.TSTypeAssertion) => judge(cast.typeAnnotation, cast.expression);
    return {
      TSAsExpression: check,
      TSSatisfiesExpression: check,
      TSTypeAssertion: check,
      "VariableDeclarator[init]"(declarator: TSESTree.VariableDeclarator): void {
        const annotation = declarator.id.typeAnnotation?.typeAnnotation;
        if (annotation !== undefined && declarator.init !== null) {
          judge(annotation, declarator.init);
        }
      },
    };
  },
};
