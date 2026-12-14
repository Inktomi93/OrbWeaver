// The site key's spelling, shared by its two builders: `pnpm unwired graph-sites` from the checker (`keySites` in
// tooling/src/unwired/questions/site-plan.ts) and a codemod from syntax (`SiteKeys` in tooling/src/codemods/lib/site-key.ts).
// Each builder reads the enclosing names and the reference kind its own way; the vocabulary, the joins and the ordinal
// count live here so a plan one writes names the sites the other reaches.
//
// - A use site is `<path>#<enclosing names>#<reference kind>#<ordinal>`; `module` stands for no enclosing name. The
//   ordinal is 0-based and counts the sites of the same reference kind in that scope, in source order.
// - A declaration's row key is `<path>:Home.member`.
// - A target is `<path>#<declaration path>`.

/**
 * What a site does, first match wins. `literal`: a string literal. `doc`: inside a doc comment. `import`: an import
 * specifier, clause or `import =`. `export`: an export specifier, `export =` or `export default`. `declaration`: the
 * name a declaration declares. `jsx`: a JSX tag name. `type`: inside a type node, `typeof x` and a heritage clause entry
 * included. `call`: the callee of a call or a tagged template, through one property access. `new`: the class a `new`
 * builds. `value`: every other read or write.
 */
export const REFERENCE_KINDS = ["literal", "doc", "import", "export", "declaration", "jsx", "type", "call", "new", "value"] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

/** The enclosing names of a site with no named scope around it. */
export const MODULE_SCOPE = "module";
/** Joins a site key's parts. */
export const KEY_JOIN = "#";
/** Joins enclosing names, and the names of a declaration path. */
export const NAME_JOIN = ".";
/** Joins a target's file and its declaration path. */
export const TARGET_JOIN = "#";
/** Joins a row key's file and its declaration path. */
export const ROW_JOIN = ":";
/** A site's group when the asked symbol's own references found it; any other group names the alias or local that did. */
export const OWN_GROUP = "own";

/** The enclosing names part of a key from the scope names around a site, outermost first. */
export const scopeNames = (outermostFirst: readonly string[]): string => (outermostFirst.length === 0 ? MODULE_SCOPE : outermostFirst.join(NAME_JOIN));

/** A declaration's row key: `<path>:<declaration path>`. */
export const rowKeyOf = (path: string, declarationPath: string): string => `${path}${ROW_JOIN}${declarationPath}`;

/** The ordinal count of one keying pass: hand it the sites in source order. */
export class SiteOrdinals {
  readonly #ordinals = new Map<string, number>();

  /** The key of the next site of `kind` in the scope `enclosing` of `path`. */
  keyOf(path: string, enclosing: string, kind: ReferenceKind): string {
    const counted = `${path}${KEY_JOIN}${enclosing}${KEY_JOIN}${kind}`;
    const ordinal = this.#ordinals.get(counted) ?? 0;
    this.#ordinals.set(counted, ordinal + 1);
    return `${counted}${KEY_JOIN}${String(ordinal)}`;
  }
}
