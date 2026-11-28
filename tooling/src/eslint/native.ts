import { dirname } from "node:path";
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { packageNameOf } from "../floor/shared-facts/package-names.ts";
import { requireTypeServices } from "./checker.ts";
import type { LibrarySources } from "./library-source.ts";
import { DRIZZLE_PACKAGE, librarySources, ORB_DB_PACKAGE, REACT_TYPES_PACKAGE, TYPES_SCOPE } from "./library-source.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { isElementFactoryCall } from "./syntax.ts";
import { baseUiBindings } from "./ui-composition.ts";

function nativeAliasFlag(symbol: ts.Symbol): boolean {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
  return (symbol.flags & ts.SymbolFlags.Alias) !== 0;
}

function nativeDeclarationExported(node: ts.FunctionDeclaration, checker: ts.TypeChecker): boolean {
  if (node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true) {
    return true;
  }
  if (node.name === undefined) {
    return false;
  }
  const symbol = checker.getSymbolAtLocation(node.name);
  const module = checker.getSymbolAtLocation(node.getSourceFile());
  return (
    symbol !== undefined &&
    module !== undefined &&
    checker.getExportsOfModule(module).some((exported) => exported === symbol || (nativeAliasFlag(exported) && checker.getAliasedSymbol(exported) === symbol))
  );
}

export const testFactoryContractRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const native = requireTypeServices(context);
    const check = (node: TSESTree.FunctionDeclaration | TSESTree.TSDeclareFunction) => {
      const declaration = native.esTreeNodeToTSNodeMap.get(node);
      if (!ts.isFunctionDeclaration(declaration) || declaration.name === undefined || !nativeDeclarationExported(declaration, native.checker)) {
        return;
      }
      const name = declaration.name.text;
      const parameters = declaration.parameters;
      const typeFlags =
        // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript formatting options compose a compiler-owned bitfield.
        ts.TypeFormatFlags.UseTypeOfFunction |
        ts.TypeFormatFlags.NoTruncation |
        ts.TypeFormatFlags.UseFullyQualifiedType |
        ts.TypeFormatFlags.WriteTypeArgumentsOfSignature;
      const pure =
        name.startsWith("make") &&
        parameters.some(
          (parameter) =>
            parameter.name.getText() === "db" ||
            native.checker.typeToString(native.checker.getTypeAtLocation(parameter), parameter, typeFlags).includes("Database"),
        );
      if (pure) {
        context.report({
          node: native.tsNodeToESTreeNodeMap.get(declaration.name),
          message: "a `make*` PURE builder accepts a db — a pure builder must stay db-free; persistence belongs to a `seed*` builder (Spine-Testing §4).",
        });
      }
    };
    return { FunctionDeclaration: check, TSDeclareFunction: check };
  },
};

const ROW_WRITE_METHODS = new Set(["insert", "update", "delete", "run", "execute", "batch"]);
const ROW_READ_METHODS = new Set(["select", "selectDistinct", "$count", "with", "all", "get", "values"]);
const ROW_READ_MEMBERS = new Set(["query", "$with"]);
// Each class that declares a database member, by where it is declared. Drizzle's library declares the query builders;
// the `@orb/db` workspace package's driver declares `batch` on the database `Db` is built from. A workspace package
// that names itself `drizzle-orm` is not drizzle, and a library that names itself `@orb/db` is not ours.
const DRIZZLE_DB_OWNERS = new Map([
  ["BaseSQLiteDatabase", { name: DRIZZLE_PACKAGE, workspace: false }],
  ["SQLiteTransaction", { name: DRIZZLE_PACKAGE, workspace: false }],
  ["NodeSqliteDatabase", { name: ORB_DB_PACKAGE, workspace: true }],
]);

function declaredBy(sources: LibrarySources, file: ts.SourceFile, owner: { readonly name: string; readonly workspace: boolean }): boolean {
  if (owner.workspace) {
    return sources.inWorkspacePackage(file) && packageNameOf(dirname(file.fileName)) === owner.name;
  }
  return sources.packageOf(file)?.name === owner.name;
}

// A member of drizzle's database or transaction class, by declaration, never by the receiver's name.
function nativeDrizzleDbMember(sources: LibrarySources, declaration: ts.Declaration | undefined, names: ReadonlySet<string>): boolean {
  if (
    declaration === undefined ||
    !(ts.isMethodDeclaration(declaration) || ts.isMethodSignature(declaration) || ts.isPropertyDeclaration(declaration)) ||
    !ts.isIdentifier(declaration.name)
  ) {
    return false;
  }
  const owner = declaration.parent;
  if (!(names.has(declaration.name.text) && (ts.isClassDeclaration(owner) || ts.isInterfaceDeclaration(owner)) && owner.name !== undefined)) {
    return false;
  }
  const declaring = DRIZZLE_DB_OWNERS.get(owner.name.text);
  return declaring !== undefined && declaredBy(sources, owner.getSourceFile(), declaring);
}

function nativeRowWriteDeclaration(sources: LibrarySources, declaration: ts.Declaration | undefined): boolean {
  return nativeDrizzleDbMember(sources, declaration, ROW_WRITE_METHODS);
}

// Spine-Testing §9: outside the persistence tier a test writes rows only through verbs. The resolved signature names the
// drizzle method however the call reaches it: a transaction handle, a root's db and a held db resolve alike. The raw
// database client is out of reach: `Db` carries no `$client`.
export const directRowWriteRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const native = requireTypeServices(context);
    const sources = librarySources(native.program, context.cwd);
    return {
      CallExpression: (node: TSESTree.CallExpression): void => {
        const call = native.esTreeNodeToTSNodeMap.get(node);
        if (ts.isCallExpression(call) && nativeRowWriteDeclaration(sources, native.checker.getResolvedSignature(call)?.declaration)) {
          context.report({
            node: node.callee,
            message:
              "A direct database write outside the persistence tier: seed through a root seed from @orb/testkit/node/composed or the production verb; a test whose subject is the table moves under tests/db/ or a persistence/ directory (Spine-Testing §9).",
          });
        }
      },
    };
  },
};

function elementKey(member: ts.Node): ts.StringLiteralLike | undefined {
  return ts.isElementAccessExpression(member) && ts.isStringLiteralLike(member.argumentExpression) ? member.argumentExpression : undefined;
}

// Spine-Testing §9: outside the persistence tier a test reads what the product shows, through a verb, never the
// storage layout. The query builders, the raw readers and the relational `db.query` door all resolve to drizzle's
// database or transaction declarations, however the receiver is spelled.
export const directRowReadRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const native = requireTypeServices(context);
    const sources = librarySources(native.program, context.cwd);
    const report = (node: TSESTree.Node): void =>
      context.report({
        node,
        message:
          "A direct database read outside the persistence tier: assert through the production read verb on the root; a case whose subject is storage moves under tests/db/ or a persistence/ directory (Spine-Testing §9).",
      });
    return {
      CallExpression: (node: TSESTree.CallExpression): void => {
        const call = native.esTreeNodeToTSNodeMap.get(node);
        if (ts.isCallExpression(call) && nativeDrizzleDbMember(sources, native.checker.getResolvedSignature(call)?.declaration, ROW_READ_METHODS)) {
          report(node.callee);
        }
      },
      // `db.query`, `db?.query` and `db["query"]` name the same member; each resolves through its key node.
      MemberExpression: (node: TSESTree.MemberExpression): void => {
        const member = native.esTreeNodeToTSNodeMap.get(node);
        const key = ts.isPropertyAccessExpression(member) ? member.name : elementKey(member);
        if (key !== undefined && ROW_READ_MEMBERS.has(key.text)) {
          const declarations = native.checker.getSymbolAtLocation(key)?.declarations ?? [];
          if (declarations.some((declaration) => nativeDrizzleDbMember(sources, declaration, ROW_READ_MEMBERS))) {
            report(node);
          }
        }
      },
    };
  },
};

export const contextReturnTypeRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const native = requireTypeServices(context);
    const sources = librarySources(native.program, context.cwd);
    const check = (node: TSESTree.Identifier) => {
      if (node.name !== "ReturnType") {
        return;
      }
      const declaration = native.esTreeNodeToTSNodeMap.get(node);
      const symbol = native.checker.getSymbolAtLocation(declaration);
      const declarations = symbol?.declarations ?? [];
      if (declarations.length > 0) {
        if (
          declarations.some(
            (item) =>
              native.program.isSourceFileDefaultLibrary(item.getSourceFile()) || sources.packageOf(item.getSourceFile())?.name.startsWith(TYPES_SCOPE) === true,
          ) &&
          declarations.every((item) => {
            const source = item.getSourceFile();
            const current = ts.findAncestor(item.parent, ts.isModuleDeclaration);
            return (
              source.isDeclarationFile &&
              (!source.statements.some((statement) => ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) ||
                (current !== undefined && current.name.getText().replaceAll(/["']/gu, "") === "global"))
            );
          })
        ) {
          context.report({ node, message: "The DI bundle type must be an explicit, hand-written interface, never reflected off a builder with ReturnType." });
        }
        return;
      }
      context.report({
        node,
        message: "Whether this ReturnType is TypeScript's reflected utility or a local type CANNOT be established: the checker binds it to no declaration.",
      });
    };
    return { Identifier: check };
  },
};

export const AMBIENT_GLOBAL_RECEIVERS = new Set(["globalThis", "self", "window"]);

function nativeUnwrapExpression(raw: ts.Node): ts.Node {
  let node = raw;
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) {
    node = node.expression;
  }
  return node;
}

function nativeSubtreeSome(node: ts.Node, predicate: (node: ts.Node) => boolean): boolean {
  return predicate(node) || ts.forEachChild(node, (child) => nativeSubtreeSome(child, predicate) || undefined) === true;
}

function nativeOwningCallable(node: ts.Node): ts.ArrowFunction | ts.FunctionDeclaration | ts.FunctionExpression | ts.MethodDeclaration | undefined {
  return ts.findAncestor(
    node.parent,
    (ancestor): ancestor is ts.ArrowFunction | ts.FunctionDeclaration | ts.FunctionExpression | ts.MethodDeclaration =>
      ts.isFunctionDeclaration(ancestor) || ts.isArrowFunction(ancestor) || ts.isFunctionExpression(ancestor) || ts.isMethodDeclaration(ancestor),
  );
}

function nativePortalExpression(attribute: ts.JsxAttribute | undefined): ts.Node | undefined {
  const initializer = attribute?.initializer;
  return initializer !== undefined && ts.isJsxExpression(initializer) && initializer.expression !== undefined
    ? nativeUnwrapExpression(initializer.expression)
    : undefined;
}

export const baseUiPortalContainerRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const native = requireTypeServices(context);
    const tags = new Set(
      baseUiBindings(context.sourceCode.ast)
        .filter((binding) => !binding.typeOnly)
        .map((binding) => `${binding.local}.Portal`),
    );
    const declarations = (node: ts.Node) => native.checker.getSymbolAtLocation(node)?.declarations ?? [];
    const check = (node: TSESTree.JSXOpeningElement) => {
      if (!tags.has(context.sourceCode.getText(node.name))) {
        return;
      }
      const portal = native.esTreeNodeToTSNodeMap.get(node);
      const callable = nativeOwningCallable(portal);
      const parameters = callable?.parameters ?? [];
      const present = parameters.some((parameter) => native.checker.getTypeAtLocation(parameter).getProperty("container") !== undefined);
      if (!present) {
        context.report({
          node: node.name,
          message: "The owning callable accepts no `container` prop at all; the caller cannot place this sealed Base UI portal.",
        });
        return;
      }
      const attribute = portal.attributes.properties.find(
        (property): property is ts.JsxAttribute => ts.isJsxAttribute(property) && property.name.getText() === "container",
      );
      const expression = nativePortalExpression(attribute);
      const parameterRead = (value: ts.Node) =>
        ts.isIdentifier(value) && declarations(value).some((declaration) => parameters.some((parameter) => parameter === declaration));
      const bindingFromParameter = (binding: ts.BindingElement) => {
        const parameter = ts.findAncestor(binding.parent, ts.isParameter);
        if (parameter !== undefined) {
          return parameters.some((candidate) => candidate === parameter);
        }
        const declaration = ts.findAncestor(binding.parent, ts.isVariableDeclaration);
        return declaration?.initializer !== undefined && parameterRead(nativeUnwrapExpression(declaration.initializer));
      };
      const forbidden =
        expression === undefined ||
        (ts.isIdentifier(expression) && expression.text === "undefined") ||
        expression.kind === ts.SyntaxKind.NullKeyword ||
        nativeSubtreeSome(
          expression,
          (value) => ts.isPropertyAccessExpression(value) && value.name.text === "body" && value.expression.getText() === "document",
        );
      const consumes =
        !forbidden &&
        nativeSubtreeSome(
          expression,
          (value) =>
            (ts.isPropertyAccessExpression(value) && value.name.text === "container" && parameterRead(nativeUnwrapExpression(value.expression))) ||
            (ts.isIdentifier(value) &&
              value.text === "container" &&
              declarations(value).some((declaration) => ts.isBindingElement(declaration) && bindingFromParameter(declaration))),
        );
      if (!consumes) {
        context.report({
          node: attribute === undefined ? node.name : native.tsNodeToESTreeNodeMap.get(attribute.name),
          message: "The container prop exists but this Base UI Portal target does not consume it; the caller seam is a dead wire.",
        });
      }
    };
    return { JSXOpeningElement: check };
  },
};

// An iframe's `title` is its accessible name (HTML-AAM), not a hover hint, so the attribute keeps its meaning there.
const NATIVE_TITLE_OWNERS = new Set(["iframe"]);

const NATIVE_TITLE_MESSAGE =
  "A native `title` is invisible on touch and is not the accessible name. Put the text in visible copy or an @orb/ui Tooltip (it describes its trigger through aria-describedby), or delete it when it repeats the accessible name (.claude/rules/ui-and-client.md).";

function fromReactTypes(sources: LibrarySources, declarations: readonly ts.Declaration[] | undefined): boolean {
  return (declarations ?? []).some((declaration) => sources.packageOf(declaration.getSourceFile())?.name === REACT_TYPES_PACKAGE);
}

// The `title` the checker binds to React's DOM attribute declarations is the browser's hover tooltip, whether it is
// spelled on an intrinsic or forwarded by a primitive's props. A component that declares its own `title` prop (a
// dialog heading, a row's visible title) binds to that declaration instead and passes.
//
// A spread is checked too: `{...{ title }}`, `{...(x ? {} : { title })}` and `{...props}` all set the attribute. A
// spread whose own `title` is React's declaration (a rest of DOM props forwarded on) sets nothing new and passes;
// the site that authored the value is checked where it was written.
//
// That site can be an object typed as React's DOM props (`const p: HTMLAttributes<HTMLSpanElement> = { title }`):
// the property is flagged where it is authored. An object inside a JSX spread is left to the spread check.
export const nativeTitleRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const native = requireTypeServices(context);
    const sources = librarySources(native.program, context.cwd);
    // The attribute names bind to transient symbols; the props type the element expects names the declaration.
    const targetIsNative = (opening: TSESTree.JSXOpeningElement): boolean => {
      if (opening.name.type === AST_NODE_TYPES.JSXIdentifier && NATIVE_TITLE_OWNERS.has(opening.name.name)) {
        return false;
      }
      const attributes = (native.esTreeNodeToTSNodeMap.get(opening) as ts.JsxOpeningLikeElement).attributes;
      return fromReactTypes(sources, native.checker.getContextualType(attributes)?.getProperty("title")?.declarations);
    };
    // An object literal whose contextual type is React's DOM props authors the attribute where the property is written.
    // `createElement("span", { title })` types its props through a generic, so a string tag in an element factory counts as DOM props.
    const intrinsicFactoryProps = (object: TSESTree.Node): boolean => {
      const call = object.parent;
      return (
        call?.type === AST_NODE_TYPES.CallExpression &&
        call.arguments[1] === object &&
        call.arguments[0]?.type === AST_NODE_TYPES.Literal &&
        typeof call.arguments[0].value === "string" &&
        isElementFactoryCall(context, call)
      );
    };
    const objectIsDomProps = (object: TSESTree.Node): boolean =>
      intrinsicFactoryProps(object) ||
      fromReactTypes(
        sources,
        native.checker.getContextualType(native.esTreeNodeToTSNodeMap.get(object) as ts.ObjectLiteralExpression)?.getProperty("title")?.declarations,
      );
    return {
      "JSXAttribute[name.name='title']": (node: TSESTree.JSXAttribute): void => {
        if (targetIsNative(node.parent)) {
          context.report({ node: node.name, message: NATIVE_TITLE_MESSAGE });
        }
      },
      "ObjectExpression > :matches(Property[computed=false][key.name='title'], Property[key.type='Literal'][key.value='title'], Property[computed=true][key.value='title'])":
        (node: TSESTree.Property): void => {
          if (objectIsDomProps(node.parent)) {
            context.report({ node: node.key, message: NATIVE_TITLE_MESSAGE });
          }
        },
      "AssignmentExpression > MemberExpression.left": (left: TSESTree.MemberExpression): void => {
        const named = left.computed
          ? left.property.type === AST_NODE_TYPES.Literal && left.property.value === "title"
          : left.property.type === AST_NODE_TYPES.Identifier && left.property.name === "title";
        const type = native.checker.getTypeAtLocation(native.esTreeNodeToTSNodeMap.get(left.object));
        if (named && fromReactTypes(sources, type.getProperty("title")?.declarations)) {
          context.report({ node: left.property, message: NATIVE_TITLE_MESSAGE });
        }
      },
      JSXSpreadAttribute: (node: TSESTree.JSXSpreadAttribute): void => {
        const spread = native.esTreeNodeToTSNodeMap.get(node);
        const type = native.checker.getTypeAtLocation(spread.expression);
        // A conditional spread is a union; any member that carries an authored `title` sets one.
        const authored = (type.isUnion() ? type.types : [type]).some((member) => {
          const title = member.getProperty("title");
          // A property already flagged at its object literal is not reported again at the spread.
          const flaggedAtLiteral = (title?.declarations ?? []).some(
            (declaration) =>
              (ts.isPropertyAssignment(declaration) || ts.isShorthandPropertyAssignment(declaration)) &&
              fromReactTypes(sources, native.checker.getContextualType(declaration.parent)?.getProperty("title")?.declarations),
          );
          return title !== undefined && !fromReactTypes(sources, title.declarations) && !flaggedAtLiteral;
        });
        if (authored && targetIsNative(node.parent)) {
          context.report({ node, message: NATIVE_TITLE_MESSAGE });
        }
      },
    };
  },
};
