// The names a module's top-level export lines export, read from syntax. Each codemod decides which module a name must
// come from; this file only reads what each line exports and from where.

import type { Syntax } from "./syntax.ts";
import { stringText } from "./syntax.ts";

/** One name an export line exports, or an `export *` line that forwards every name of its module. */
export interface ExportEntry<N> {
  readonly statement: N;
  /** The specifier its `from` clause names; null for a line with none. */
  readonly source: string | null;
  /** The name it reads: a local binding, or the source's name with `from`; `*` for a whole-module `export * as ns`; null for a bare `export *`. */
  readonly local: string | null;
  /** The name it exports; null for a bare `export *`. */
  readonly exported: string | null;
}

// The names a declaration an export line holds declares: its own name, or each declarator's.
function declaredNames<N extends Syntax<N>>(declaration: N): readonly string[] {
  const own = declaration.field("name");
  if (own !== null) {
    return [own.text()];
  }
  return declaration
    .children()
    .filter((child) => child.kind() === "variable_declarator")
    .flatMap((declarator) => {
      const name = declarator.field("name");
      return name?.kind() === "identifier" ? [name.text()] : [];
    });
}

// The entries one top-level export line holds.
function entriesOf<N extends Syntax<N>>(statement: N): readonly ExportEntry<N>[] {
  const from = statement.field("source");
  const source = from === null ? null : (stringText(from) ?? null);
  const declaration = statement.field("declaration");
  if (declaration !== null) {
    return declaredNames(declaration).map((name) => ({ statement, source, local: name, exported: name }));
  }
  const clause = statement.children().find((child) => child.kind() === "export_clause");
  if (clause !== undefined) {
    return clause
      .children()
      .filter((child) => child.kind() === "export_specifier")
      .map((specifier) => {
        const local = specifier.field("name");
        const localName = local === null ? "" : (stringText(local) ?? local.text());
        const alias = specifier.field("alias");
        return { statement, source, local: localName, exported: alias === null ? localName : (stringText(alias) ?? alias.text()) };
      });
  }
  const namespace = statement.children().find((child) => child.kind() === "namespace_export");
  const nsName = namespace?.children().find((child) => child.isNamed());
  if (namespace !== undefined) {
    return nsName === undefined ? [] : [{ statement, source, local: "*", exported: stringText(nsName) ?? nsName.text() }];
  }
  return source === null ? [] : [{ statement, source, local: null, exported: null }];
}

/** Every top-level export entry of a module, in source order. */
export const exportEntries = <N extends Syntax<N>>(top: Pick<Syntax<N>, "children">): readonly ExportEntry<N>[] =>
  top
    .children()
    .filter((child) => child.kind() === "export_statement")
    .flatMap((statement) => entriesOf(statement));

/**
 * Whether the module `top` exports `name` by an entry `accepts` takes: an entry exported as `name`, or a bare `export *`
 * line, which may forward it. The caller says which module the name must come from.
 */
export const exportsName = <N extends Syntax<N>>(top: Pick<Syntax<N>, "children">, name: string, accepts: (entry: ExportEntry<N>) => boolean): boolean =>
  exportEntries(top).some((entry) => (entry.exported === null || entry.exported === name) && accepts(entry));
