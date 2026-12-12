// What a file declares by name, read from a parse alone: its top-level bindings and the members their own declarations
// spell. The ledger's covers (ledger-covers.ts) and the comment cite grammar's symbol cites
// (tests/tooling/doc/comment-path-citations.repo.int.test.ts) both judge a name gone by this one reader.
import type { Declaration, Node, SourceFile } from "@typescript/native/ast";
import {
  getNameOfDeclaration,
  isClassDeclaration,
  isEnumDeclaration,
  isExportDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isModuleDeclaration,
  isNamedExports,
  isObjectLiteralExpression,
  isPrivateIdentifier,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeReferenceNode,
  isVariableStatement,
} from "@typescript/native/ast";

/** The top-level declarations of a file, each with the name it binds, as written: an interface, type, class, function,
 *  enum, namespace or variable. */
export function topLevelDeclarations(source: SourceFile): readonly (readonly [string, Node])[] {
  return source.statements.flatMap((statement): (readonly [string, Node])[] => {
    if (isVariableStatement(statement)) {
      return statement.declarationList.declarations.flatMap((declaration) =>
        isIdentifier(declaration.name) ? [[declaration.name.text, declaration] as const] : [],
      );
    }
    if (isModuleDeclaration(statement)) {
      return isIdentifier(statement.name) ? [[statement.name.text, statement]] : [];
    }
    const named =
      isInterfaceDeclaration(statement) ||
      isTypeAliasDeclaration(statement) ||
      isClassDeclaration(statement) ||
      isFunctionDeclaration(statement) ||
      isEnumDeclaration(statement);
    return named && statement.name !== undefined ? [[statement.name.text, statement]] : [];
  });
}

/** The top-level declarations of a file under a name. */
export const declarationsNamed = (source: SourceFile, name: string): readonly Node[] =>
  topLevelDeclarations(source).flatMap(([bound, declaration]) => (bound === name ? [declaration] : []));

/** The names a file's export lists carry: `export { name }`, `export { other as name }` and the same from a module. */
export function exportedNames(source: SourceFile): readonly string[] {
  return source.statements.flatMap((statement) =>
    isExportDeclaration(statement) && statement.exportClause !== undefined && isNamedExports(statement.exportClause)
      ? statement.exportClause.elements.map((element) => element.name.text)
      : [],
  );
}

/** The module specifiers a file re-exports whole with `export * from`, as written. A namespace re-export
 *  (`export * as trace from …`) binds one name and is no whole re-export. */
export function starExportSpecifiers(source: SourceFile): readonly string[] {
  return source.statements.flatMap((statement) =>
    isExportDeclaration(statement) &&
    statement.exportClause === undefined &&
    statement.moduleSpecifier !== undefined &&
    isStringLiteral(statement.moduleSpecifier)
      ? [statement.moduleSpecifier.text]
      : [],
  );
}

/** The member names a declaration spells at any depth, or null when its members come from a type it only refers to (an
 *  alias of `Omit<…>`, a function's return): those the checker would have to read, so no member is judged gone. */
export function spelledMembers(declaration: Node): ReadonlySet<string> | null {
  const names = new Set<string>();
  const keyOf = (member: Declaration): void => {
    const name = getNameOfDeclaration(member);
    if (name !== undefined && (isIdentifier(name) || isStringLiteral(name) || isPrivateIdentifier(name))) {
      names.add(name.text);
    }
  };
  // True when this node or one below it spells a member list.
  const visit = (node: Node): boolean => {
    let readable = false;
    if (isTypeLiteralNode(node) || isInterfaceDeclaration(node) || isClassDeclaration(node) || isEnumDeclaration(node)) {
      readable = true;
      for (const member of node.members) {
        keyOf(member);
      }
    } else if (isObjectLiteralExpression(node)) {
      readable = true;
      for (const property of node.properties) {
        keyOf(property);
      }
    }
    if (!isTypeReferenceNode(node)) {
      // Block body: a truthy callback result stops forEachChild.
      node.forEachChild((child) => {
        readable = visit(child) || readable;
      });
    }
    return readable;
  };
  return visit(declaration) ? names : null;
}
