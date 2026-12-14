// Binding proof: whether a name a codemod matched is the declaration its plan names, decided by the semantic lookup and
// never by the name's text. A local declaration of the same text is never the planned one.
//
// The lookup answers `external` for an import whose module resolves in the workspace, with the declaration itself as
// its node, reached through any specifier or barrel; the run's target must hold the declaring file. For a module that
// does not resolve it answers with the import's own node (`kind` `local` or `import`), so the file's import statement,
// read by `importBinding`, is the proof (`.claude/skills/codemod/reference/semantic.md`, "Is a name an import").
//
// A module-level destructure of an awaited dynamic import, `const { name } = await import("x")`, binds like a static
// import. In the declaring file itself, the planned name is its own module-level declaration.

import type { AnalysisLanguage } from "codemod/semantic";
import { symbols } from "codemod/semantic";
import { declarationAt } from "./site-key.ts";
import type { Syntax } from "./syntax.ts";
import { keyText, stringText, unwrap } from "./syntax.ts";

/** The import that binds a local name: the specifier as the file spells it, and the exported name it reads. */
export interface ImportBinding {
  readonly from: string;
  /** The exported name: `default` for a default import, `*` for a namespace import. */
  readonly name: string;
}

/** The declaration a plan names, and how an import of it is recognised. */
export interface PlannedName {
  /** The exported name. */
  readonly name: string;
  /** The specifier an import must spell when its module does not resolve in the workspace. */
  readonly from: string;
  /** The path of the declaring file, relative to the target: an import that resolves must reach a declaration there. */
  readonly declaredIn?: string;
}

const DEFAULT_EXPORT = "default";
const NAMESPACE_EXPORT = "*";

/** The lookup's language for a run's language: the TSX grammar for `.tsx`, the TypeScript one otherwise. */
export const analysisLanguage = (language: string): AnalysisLanguage => (language === "tsx" ? "tsx" : "typescript");

// The exported name a named import list binds to `localName`; a quoted name (`{ "a-b" as ab }`) reads as its text.
function namedImport<N extends Syntax<N>>(list: N, localName: string): string | undefined {
  for (const specifier of list.children().filter((child) => child.kind() === "import_specifier")) {
    const name = specifier.field("name");
    if (name !== null && (specifier.field("alias") ?? name).text() === localName) {
      return stringText(name) ?? name.text();
    }
  }
  return undefined;
}

// The exported name one part of an import clause binds to `localName`: a default, a namespace or a named list.
function importedNameIn<N extends Syntax<N>>(part: N, localName: string): string | undefined {
  switch (part.kind()) {
    case "identifier":
      return part.text() === localName ? DEFAULT_EXPORT : undefined;
    case "namespace_import":
      return part.children().some((child) => child.kind() === "identifier" && child.text() === localName) ? NAMESPACE_EXPORT : undefined;
    case "named_imports":
      return namedImport(part, localName);
    default:
      return undefined;
  }
}

/** The specifier of the dynamic import a declarator's value awaits, `await import("x")`; undefined for any other value. */
export function dynamicSpecifier<N extends Syntax<N>>(value: N): string | undefined {
  const awaited = value.kind() === "await_expression" ? value.children().find((child) => child.isNamed()) : value;
  const call = awaited === undefined ? undefined : unwrap(awaited);
  const argument =
    call?.kind() === "call_expression" && call.field("function")?.kind() === "import"
      ? call
          .field("arguments")
          ?.children()
          .find((child) => child.isNamed())
      : undefined;
  return argument === undefined ? undefined : stringText(argument);
}

// The exported name an object pattern binds to `localName`: `{ name }` or `{ name: localName }`.
function destructuredName<N extends Syntax<N>>(pattern: N, localName: string): string | undefined {
  for (const member of pattern.children()) {
    if (member.kind() === "shorthand_property_identifier_pattern" && member.text() === localName) {
      return localName;
    }
    const key = member.kind() === "pair_pattern" ? member.field("key") : null;
    if (key !== null && member.field("value")?.text() === localName) {
      return keyText(key);
    }
  }
  return undefined;
}

// The dynamic import a module-level declaration destructures into `localName`; null when none does.
function dynamicBinding<N extends Syntax<N>>(statement: N, localName: string): ImportBinding | null {
  for (const declarator of statement.children().filter((child) => child.kind() === "variable_declarator")) {
    const pattern = declarator.field("name");
    const value = declarator.field("value");
    const from = value === null ? undefined : dynamicSpecifier(value);
    const name = pattern?.kind() === "object_pattern" && from !== undefined ? destructuredName(pattern, localName) : undefined;
    if (from !== undefined && name !== undefined) {
      return { from, name };
    }
  }
  return null;
}

const DECLARATIONS: ReadonlySet<string> = new Set(["lexical_declaration", "variable_declaration"]);

/** The module-level import, static or a destructured dynamic one, that binds `localName`, by the file's own text; null when none does. */
export function importBinding<N extends Syntax<N>>(root: Pick<Syntax<N>, "children">, localName: string): ImportBinding | null {
  for (const statement of root.children().filter((child) => DECLARATIONS.has(child.kind()))) {
    const binding = dynamicBinding(statement, localName);
    if (binding !== null) {
      return binding;
    }
  }
  for (const statement of root.children().filter((child) => child.kind() === "import_statement")) {
    const source = statement.field("source");
    const from = source === null ? undefined : stringText(source);
    const clause = statement.children().find((child) => child.kind() === "import_clause");
    const name =
      from === undefined ? undefined : clause?.children().reduce<string | undefined>((found, part) => found ?? importedNameIn(part, localName), undefined);
    if (from !== undefined && name !== undefined) {
      return { from, name };
    }
  }
  return null;
}

/** Whether `file` is `path` or ends in it at a directory boundary. */
const isFile = (file: string, path: string): boolean => file === path || file.endsWith(`/${path}`);

/**
 * The import a name reads, or null when the lookup finds it declared in this file or not at all. A resolved import
 * reports the file's own spelling of it too.
 */
export function importOf<N extends Syntax<N>>(identifier: N, language: string): ImportBinding | null {
  return importFor(identifier, definitionOf(identifier, language));
}

const definitionOf = <N extends Syntax<N>>(identifier: N, language: string): Definition | undefined =>
  symbols(analysisLanguage(language)).definition.get(identifier.key())?.[0];

type Definition = NonNullable<ReturnType<ReturnType<typeof symbols>["definition"]["get"]>>[number];

// A local definition still reads an import when it sits in an import statement or a module-level dynamic-import destructure.
function importFor<N extends Syntax<N>>(identifier: N, definition: Definition | undefined): ImportBinding | null {
  if (definition === undefined) {
    return null;
  }
  const binding = importBinding(identifier.getRoot().root(), identifier.text());
  if (definition.kind === "external" || definition.node.ancestors().some((ancestor) => ancestor.kind() === "import_statement")) {
    return binding;
  }
  const name = definition.nameNode ?? definition.node;
  const declarator = [name, ...name.ancestors()].find((node) => node.kind() === "variable_declarator");
  const statement = declarator?.parent();
  return statement !== undefined && statement !== null && statement.parent()?.kind() === "program" && dynamicBinding(statement, identifier.text()) !== null
    ? binding
    : null;
}

// Whether a local definition is the file's own module-level declaration of `name`: a nested local of that text is not.
function declaresHere(definition: Definition, name: string): boolean {
  const declared = declarationAt(definition.root.root(), name)?.field("name");
  const own = definition.nameNode ?? definition.node;
  return declared !== undefined && declared !== null && declared.range().start.index === own.range().start.index;
}

/**
 * Whether a name is the planned declaration: with `declaredIn`, a resolved import must reach a declaration of that name in
 * that file; otherwise, and for a module that does not resolve, the file's import must spell the planned specifier and name.
 */
export function bindsPlanned<N extends Syntax<N>>(identifier: N, planned: PlannedName, language: string): boolean {
  const definition = definitionOf(identifier, language);
  if (definition?.kind === "external" && planned.declaredIn !== undefined) {
    // The node may be the whole declarator or `export default` statement; the name node is the name.
    const name = definition.nameNode ?? definition.node;
    return isFile(definition.root.relativeFilename(), planned.declaredIn) && name.text() === planned.name;
  }
  if (definition?.kind === "local" && planned.declaredIn !== undefined && isFile(definition.root.relativeFilename(), planned.declaredIn)) {
    return declaresHere(definition, planned.name);
  }
  const binding = importFor(identifier, definition);
  return binding?.from === planned.from && binding.name === planned.name;
}
