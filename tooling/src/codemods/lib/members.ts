// Deleting members of comma-separated lists: arguments, object members, enum members, import or export specifiers,
// declarators. The list stays well formed, and a list whose every member goes takes its statement with it.
//
// - Every declarator of a declaration removes the declaration, every export specifier its export, and every named
//   import its import when the import binds nothing else.
// - Members deleted together are one run: neighbours share one span, and a run that ends the list takes the comma after
//   the last member that stays.
// - A run on lines of its own goes with those lines and the comments directly above it; an inline run goes with its
//   commas and the space after them.

import type { Edit } from "codemod/ast-grep";
import type { Syntax } from "./syntax.ts";

const COMMENT = "comment";
const COMMA = ",";
const DOC_OPEN = "/**";
const VARIABLE_STATEMENTS: ReadonlySet<string> = new Set(["lexical_declaration", "variable_declaration"]);

const deletion = (startPos: number, endPos: number): Edit => ({ startPos, endPos, insertedText: "" });

const isMember = <N extends Syntax<N>>(node: N): boolean => node.isNamed() && node.kind() !== COMMENT;

const startLine = <N extends Syntax<N>>(node: N): number => node.range().start.line;
const endLine = <N extends Syntax<N>>(node: N): number => node.range().end.line;

// A comment that starts on the line its previous token ends on trails that token: `a: 1, // about a`.
function trailsToken<N extends Syntax<N>>(comment: N): boolean {
  const before = comment.prev();
  return before !== null && before.kind() !== COMMENT && endLine(before) === startLine(comment);
}

/**
 * The comments directly above `node`, each on the line before the next or on its own line, nearest last. None when a
 * blank line parts them, and never a comment that trails the token before it on that token's line.
 */
export function leadingComments<N extends Syntax<N>>(node: N): readonly N[] {
  const comments: N[] = [];
  let first = node;
  for (let above = node.prev(); above?.kind() === COMMENT && endLine(above) + 1 >= startLine(first) && !trailsToken(above); above = above.prev()) {
    comments.unshift(above);
    first = above;
  }
  return comments;
}

// A statement that declares: a doc block above it documents it. An import or an export list declares nothing, so a doc
// block above one at the file's start is the file's header.
const isDeclaration = <N extends Syntax<N>>(statement: N): boolean =>
  statement.kind() !== "import_statement" && !(statement.kind() === "export_statement" && statement.field("declaration") === null);

// The token before `node`, past the comments directly above it.
function tokenBefore<N extends Syntax<N>>(node: N): N | null {
  return (leadingComments(node)[0] ?? node).prev();
}

/**
 * The span that removes a whole statement with its own lines and the comments directly above it. Comments that open
 * the block are its header, not the statement's, so they stay; at the file's start only a declaration's doc block goes.
 */
export function statementDeletion<N extends Syntax<N>>(statement: N): Edit {
  const before = tokenBefore(statement);
  if (before !== null) {
    return deletion(before.range().end.index, statement.range().end.index);
  }
  // At the file's start a comment above the statement is the file's header, except a doc block on a declaration.
  const comments = isDeclaration(statement) ? leadingComments(statement) : [];
  const first = comments.at(comments.findLastIndex((comment) => !comment.text().startsWith(DOC_OPEN)) + 1) ?? statement;
  return deletion(first.range().start.index, statement.next()?.range().start.index ?? statement.range().end.index);
}

// The statement a list's removal empties: a declaration, an export list, or a named import list beside no default or
// namespace import. Null for any other list, which stays as an empty pair of brackets.
function statementOf<N extends Syntax<N>>(list: N): N | null {
  if (VARIABLE_STATEMENTS.has(list.kind())) {
    const exported = list.parent();
    return exported?.kind() === "export_statement" ? exported : list;
  }
  if (list.kind() === "export_clause") {
    return list.parent();
  }
  const clause = list.parent();
  return list.kind() === "named_imports" && clause?.children().filter(isMember).length === 1 ? (clause.parent() ?? null) : null;
}

// The comma after `node` and how far its removal reaches: through a comment on the comma's line. Null with no comma.
function commaAfter<N extends Syntax<N>>(node: N): { readonly end: number; readonly next: N | null } | null {
  const comma = node.next();
  if (comma?.kind() !== COMMA) {
    return null;
  }
  const trailing = comma.next();
  const last = trailing?.kind() === COMMENT && startLine(trailing) === endLine(comma) ? trailing : comma;
  return { end: last.range().end.index, next: last.next() };
}

// The span of one run of deleted members, `first` through `last`, with `kept` the member before it and `next` the
// member after it that stay, either absent.
function runDeletion<N extends Syntax<N>>(first: N, last: N, kept: N | undefined, next: N | undefined): Edit {
  const before = tokenBefore(first);
  const comma = commaAfter(last);
  if (next !== undefined && comma !== null) {
    const ownLines = before !== null && endLine(before) < startLine(first) && startLine(next) > endLine(last);
    return ownLines ? deletion(before.range().end.index, comma.end) : deletion(first.range().start.index, next.range().start.index);
  }
  if (comma !== null) {
    // The run ends a list written with a trailing comma: the comma before it stays as the new trailing one.
    return deletion(before?.range().end.index ?? first.range().start.index, comma.end);
  }
  // The run ends the list: it takes the comma after the last member that stays, or the space after the opening token.
  return deletion(kept?.range().end.index ?? before?.range().end.index ?? first.range().start.index, last.range().end.index);
}

// The spans that delete `doomed` from one list's `members`.
function listDeletions<N extends Syntax<N>>(list: N, members: readonly N[], doomed: ReadonlySet<number>): readonly Edit[] {
  const statement = members.every((member) => doomed.has(member.id())) ? statementOf(list) : null;
  if (statement !== null) {
    return [statementDeletion(statement)];
  }
  const edits: Edit[] = [];
  for (let at = 0; at < members.length; at += 1) {
    const first = members[at];
    if (first === undefined || !doomed.has(first.id())) {
      continue;
    }
    let end = at;
    while (members[end + 1] !== undefined && doomed.has(members[end + 1]?.id() ?? -1)) {
      end += 1;
    }
    edits.push(runDeletion(first, members[end] ?? first, members[at - 1], members[end + 1]));
    at = end;
  }
  return edits;
}

/** The edits that delete every node in `nodes` from the list it sits in, members of one list deleted together. */
export function deleteMembers<N extends Syntax<N>>(nodes: readonly N[]): readonly Edit[] {
  const byList = new Map<number, { readonly list: N; readonly doomed: Set<number> }>();
  for (const node of nodes) {
    const list = node.parent();
    if (list !== null) {
      const entry = byList.get(list.id()) ?? { list, doomed: new Set<number>() };
      entry.doomed.add(node.id());
      byList.set(list.id(), entry);
    }
  }
  return [...byList.values()].flatMap(({ list, doomed }) => listDeletions(list, list.children().filter(isMember), doomed));
}

/** The edit that deletes `node` from the list it sits in, or its statement when it is the statement's only member. */
export function deleteMember<N extends Syntax<N>>(node: N): Edit {
  const [edit] = deleteMembers([node]);
  return edit ?? deletion(node.range().start.index, node.range().end.index);
}
