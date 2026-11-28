// The key the graph gives a declaration in the tree. It imports no other graph module, so every graph module can name
// a declaration without an import cycle.
import { SyntaxKind } from "@typescript/native/ast";

/** A declaration in the tree: its repository-relative file, its span and its syntax kind. */
export type DeclKey = `${string}#${number}-${number}.${number}`;

// A key's kind segment was written from a node's kind, so it always names one.
const isSyntaxKind = (value: number): value is SyntaxKind => value in SyntaxKind;

/** The file, span and kind a declaration key names. */
export function declKeyParts(key: DeclKey): { readonly file: string; readonly pos: number; readonly end: number; readonly kind: SyntaxKind } {
  const hash = key.lastIndexOf("#");
  const dash = key.indexOf("-", hash);
  const dot = key.indexOf(".", dash);
  const kind = Number(key.slice(dot + 1));
  return {
    file: key.slice(0, hash),
    pos: Number(key.slice(hash + 1, dash)),
    end: Number(key.slice(dash + 1, dot)),
    kind: isSyntaxKind(kind) ? kind : SyntaxKind.Unknown,
  };
}
