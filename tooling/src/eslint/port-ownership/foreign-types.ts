// Which named types in a shape a shared home cannot hold, by where each is declared. The shared homes are contracts and
// the server ports tier (D367), which reach kit, zod, the standard library, the repository's ambient declarations and
// each other. A server domain type is domain data that moves with the shape; a platform global, an `@orb/db` or an
// `@orb/inference` type is a runtime type that stays with its owner.
import { basename } from "node:path";
import ts from "typescript";
import type { LibrarySources } from "../library-source.ts";
import { DRIZZLE_PACKAGE } from "../library-source.ts";
import { posixPath } from "../syntax.ts";

// The workspace files and the libraries a shared home reaches; of the standard library, every file but the DOM's.
const CONTRACTS_REACH = /\/packages\/(?:contracts|kit)\/src\/|\/packages\/server\/src\/ports\//u;
const REACHED_LIBRARIES: ReadonlySet<string> = new Set(["zod", "@total-typescript/ts-reset"]);
const DOM_LIBRARY = /^lib\.dom\b/u;
const FOREIGN_HOMES = [
  { kind: "server", pattern: /\/packages\/(?:server|default-content)\/src\//u },
  { kind: "db", pattern: /\/packages\/db\/src\//u },
  { kind: "inference", pattern: /\/packages\/inference\/src\//u },
] as const;
/** `platform`: a global the runtime supplies (`AbortSignal`, `Buffer`) or another library outside contracts' reach.
 *  `kept`: a server type the tool-registry ruling keeps in its domain. */
type ForeignKind = (typeof FOREIGN_HOMES)[number]["kind"] | "platform" | "kept";
export type ForeignTypes = Readonly<Record<ForeignKind, readonly string[]>>;

// Server types the tool-registry ruling keeps in their domain, by name, with the plan for a consumer that names one.
const KEPT_SHAPES: ReadonlyMap<string, string> = new Map([
  ["ResolvedToolSet", "ResolvedToolSet stays private to tool-use: the consumer takes it as an opaque type parameter"],
]);

/** The `@orb/db` types that carry a database handle or an unexecuted statement across a boundary. */
const DB_HANDLE_TYPES: ReadonlySet<string> = new Set(["DatabaseHandle", "BatchHandle", "StatementToken", "AwaitableStatementToken", "SQL", "DbAssemblyInput"]);

// A root ambient declaration (`reset.d.ts`, `platform.d.ts`) is the tree's own file outside every package.
const isAmbient = (path: string): boolean => path.endsWith(".d.ts") && !path.includes("/packages/");

// The program answers where a file comes from: the standard library, a library's package, or the tree's own file.
function foreignKind(sources: LibrarySources, file: ts.SourceFile): ForeignKind | null {
  if (sources.isDefaultLibrary(file)) {
    return DOM_LIBRARY.test(basename(file.fileName)) ? "platform" : null;
  }
  if (sources.isLibrary(file)) {
    const library = sources.packageOf(file)?.name;
    if (library !== undefined && REACHED_LIBRARIES.has(library)) {
      return null;
    }
    return library === DRIZZLE_PACKAGE ? "db" : "platform";
  }
  const path = posixPath(file.fileName);
  if (isAmbient(path) || CONTRACTS_REACH.test(path)) {
    return null;
  }
  return FOREIGN_HOMES.find(({ pattern }) => pattern.test(path))?.kind ?? "platform";
}

/** A symbol through its import alias to the declaration it names. */
export const aliased = (checker: ts.TypeChecker, symbol: ts.Symbol | undefined): ts.Symbol | undefined =>
  // biome-ignore lint/suspicious/noBitwiseOperators: SymbolFlags is a compiler-owned bitfield.
  symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;

/** The named types `node` mentions that packages/contracts cannot reach, by kind. */
export function foreignTypes(sources: LibrarySources, checker: ts.TypeChecker, node: ts.Node): ForeignTypes {
  const found: Record<ForeignKind, Set<string>> = { server: new Set(), db: new Set(), inference: new Set(), platform: new Set(), kept: new Set() };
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
    const kind = foreignKind(sources, declaration.getSourceFile());
    const name = reference.typeName.getText();
    if (kind !== null) {
      found[kind === "server" && KEPT_SHAPES.has(name) ? "kept" : kind].add(name);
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
  return {
    server: [...found.server].sort(),
    db: [...found.db].sort(),
    inference: [...found.inference].sort(),
    platform: [...found.platform].sort(),
    kept: [...found.kept].sort(),
  };
}

export const mergeForeignTypes = (parts: readonly ForeignTypes[]): ForeignTypes => ({
  server: [...new Set(parts.flatMap((part) => part.server))].sort(),
  db: [...new Set(parts.flatMap((part) => part.db))].sort(),
  inference: [...new Set(parts.flatMap((part) => part.inference))].sort(),
  platform: [...new Set(parts.flatMap((part) => part.platform))].sort(),
  kept: [...new Set(parts.flatMap((part) => part.kept))].sort(),
});

/** The types a shape names that stay with their owners, so the shape splits rather than moving whole. */
export const runtimeTypes = (foreign: ForeignTypes): readonly string[] => [...foreign.platform, ...foreign.db, ...foreign.inference, ...foreign.kept];

export const passesDbHandle = (foreign: ForeignTypes): boolean => foreign.db.some((name) => DB_HANDLE_TYPES.has(name.replace(/^.*\./u, "")));

/** A split is done when the signature names runtime types and no server data: its data already comes from contracts.
 *  A db handle never counts as done; the ledger decides whether its batch is a ruled joint batch. */
export const isSplitSignature = (foreign: ForeignTypes): boolean => runtimeTypes(foreign).length > 0 && foreign.server.length === 0 && !passesDbHandle(foreign);

export function describeForeignTypes(foreign: ForeignTypes): string {
  const labels: Readonly<Record<ForeignKind, string>> = {
    server: "data to contracts",
    platform: "platform",
    db: "@orb/db",
    inference: "@orb/inference",
    kept: "stays by ruling",
  };
  const rulings = foreign.kept.flatMap((name) => KEPT_SHAPES.get(name) ?? []);
  return [
    ...(Object.keys(labels) as ForeignKind[]).filter((kind) => foreign[kind].length > 0).map((kind) => `${labels[kind]}: ${foreign[kind].join(", ")}`),
    ...rulings,
  ].join("; ");
}
