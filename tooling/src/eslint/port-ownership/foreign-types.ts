// The named types a shape mentions, read through the TypeScript 6 checker and classified by where each is declared
// ({@link foreignKindOf} holds the classification both compilers share).
import ts from "typescript";
import type { ForeignKind, ForeignTypes } from "../../floor/shared-facts/port-restatement.ts";
import { foreignKindOf, foreignTypesOf } from "../../floor/shared-facts/port-restatement.ts";
import type { LibrarySources } from "../library-source.ts";
import { posixPath } from "../syntax.ts";

/** A symbol through its import alias to the declaration it names. */
export const aliased = (checker: ts.TypeChecker, symbol: ts.Symbol | undefined): ts.Symbol | undefined =>
  // biome-ignore lint/suspicious/noBitwiseOperators: SymbolFlags is a compiler-owned bitfield.
  symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;

// The program answers where a file comes from: the standard library, a library's package, or the tree's own file.
const kindOfFile = (sources: LibrarySources, file: ts.SourceFile): ForeignKind | null =>
  foreignKindOf({
    defaultLibrary: sources.isDefaultLibrary(file),
    library: sources.isLibrary(file),
    packageName: sources.packageOf(file)?.name ?? null,
    path: posixPath(file.fileName),
  });

/** The named types `node` mentions that packages/contracts cannot reach, by kind. */
export function foreignTypes(sources: LibrarySources, checker: ts.TypeChecker, node: ts.Node): ForeignTypes {
  const named: { kind: ForeignKind; name: string }[] = [];
  const followed = new Set<ts.Node>();
  const classify = (reference: ts.TypeReferenceNode, declaration: ts.Declaration): void => {
    // A type parameter belongs to the signature that declares it, wherever that signature moves.
    if (ts.isTypeParameterDeclaration(declaration)) {
      return;
    }
    // A rename (`type SideGenSampling = RolePresetParams`) is classified at the type it names, and an op alias
    // (`type CopyHandoffBooksOp = (args: …) => …`) at the types its signature names: an op's name is no data.
    const followsThrough = (alias: ts.TypeAliasDeclaration): boolean =>
      ts.isTypeReferenceNode(alias.type) || (ts.isFunctionTypeNode(alias.type) && alias.typeParameters === undefined);
    if (ts.isTypeAliasDeclaration(declaration) && followsThrough(declaration)) {
      if (!followed.has(declaration)) {
        followed.add(declaration);
        visit(declaration.type);
      }
      return;
    }
    const kind = kindOfFile(sources, declaration.getSourceFile());
    if (kind !== null) {
      named.push({ kind, name: reference.typeName.getText() });
    }
  };
  const visit = (child: ts.Node): void => {
    if (ts.isTypeReferenceNode(child)) {
      for (const declaration of aliased(checker, checker.getSymbolAtLocation(child.typeName))?.declarations ?? []) {
        classify(child, declaration);
      }
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return foreignTypesOf(named);
}
