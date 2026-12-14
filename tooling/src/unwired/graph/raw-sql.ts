// Column writes that raw SQL text spells: a drizzle `sql` template whose statement is `INSERT INTO <table> (<columns>)`,
// `UPDATE <table> SET <column> = …` or an upsert's `DO UPDATE SET <column> = …` writes each column it names.
//
// - A column is matched by its table's SQL name and its own SQL name, both read from the schema declaration (the
//   table builder's and the column builder's first string argument, else the column's key, as drizzle names it). A
//   name no schema table declares under that table writes nothing, so two tables that share a column name stay apart.
// - A table or column interpolated into the template is a value, not text, and names nothing here.
// - The tag counts only when every declaration its name resolves to is drizzle-orm's (drizzle-rows.ts drizzleDeclares).

import type { Expression, Node, SourceFile, TaggedTemplateExpression } from "@typescript/native/ast";
import {
  isCallExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTemplateExpression,
} from "@typescript/native/ast";
import type { APIRequestGenerator } from "@typescript/native/sync";
import { drizzleDeclares, schemaTablesOf } from "../drizzle-rows.ts";
import type { NativeWorld } from "../native.ts";
import { childrenOf, walkNodes } from "../native.ts";
import type { DeclKey } from "./decl-key.ts";
import { allOf } from "./resolve.ts";
import type { GraphState } from "./state.ts";

// A file names a raw write only where its text spells one of these, so every other file skips the tree walk.
const WRITE_WORDS = /\b(?:INSERT\s+INTO|UPDATE)\b/iu;
const INSERT = String.raw`\bINSERT\s+(?:OR\s+\w+\s+)?INTO\s+"?(\w+)"?\s*\(([^)]*)\)`;
const INSERT_COLUMNS = new RegExp(INSERT, "giu");
const INSERT_TABLE = new RegExp(INSERT, "iu");
const UPDATE_TABLE = /\bUPDATE\s+"?(\w+)"?\s+(?:AS\s+\w+\s+)?SET\b/iu;
// A SET list runs to the clause that ends it.
const SET_LIST = /\bSET\b([\s\S]*?)(?=\bWHERE\b|\bRETURNING\b|\bFROM\b|\bON\s+CONFLICT\b|;|$)/giu;
const ASSIGNED = /(?:^|,)\s*"?(\w+)"?\s*=(?!=)/gu;
const LISTED = /^\s*"?(\w+)"?\s*$/u;
// What an interpolation reads as in the joined text: no SQL name matches it.
const HOLE = " ? ";

// Each table's columns by SQL name, under the table's SQL name: one world's schema, settled once.
type ColumnsBySqlName = ReadonlyMap<string, ReadonlyMap<string, DeclKey>>;
const SQL_NAMES = new WeakMap<NativeWorld, ColumnsBySqlName>();

// The first string argument of the call a builder chain starts from: `text("plugin_id").notNull()` names `plugin_id`.
function builderName(initializer: Expression): string | null {
  let node: Node = initializer;
  while (true) {
    if (isCallExpression(node) && isPropertyAccessExpression(node.expression)) {
      node = node.expression.expression;
    } else if (isCallExpression(node)) {
      const [first] = node.arguments;
      return first !== undefined && isStringLiteral(first) ? first.text : null;
    } else {
      return null;
    }
  }
}

function* columnsBySqlNameOf(state: GraphState): APIRequestGenerator<ColumnsBySqlName> {
  const { world } = state;
  const known = SQL_NAMES.get(world);
  if (known !== undefined) {
    return known;
  }
  const tables = new Map<string, Map<string, DeclKey>>();
  for (const { definition, columns } of yield* schemaTablesOf(world)) {
    const [named] = definition.arguments;
    if (named === undefined || !isStringLiteral(named)) {
      continue;
    }
    const bySql = tables.get(named.text) ?? new Map<string, DeclKey>();
    for (const column of columns) {
      const { parent } = column;
      const sqlName = isPropertyAssignment(parent) ? builderName(parent.initializer) : null;
      bySql.set(sqlName ?? column.text, state.resolver.keyOf(parent));
    }
    tables.set(named.text, bySql);
  }
  SQL_NAMES.set(world, tables);
  return tables;
}

// The template's text with each interpolation as a hole.
function templateText(node: TaggedTemplateExpression): string {
  const { template } = node;
  if (isNoSubstitutionTemplateLiteral(template)) {
    return template.text;
  }
  return isTemplateExpression(template) ? [template.head.text, ...template.templateSpans.map(({ literal }) => literal.text)].join(HOLE) : "";
}

// The columns one statement's text writes, as table and column SQL names.
function rawWrites(text: string): readonly { readonly table: string; readonly column: string }[] {
  const writes: { table: string; column: string }[] = [];
  for (const [, table = "", listed = ""] of text.matchAll(INSERT_COLUMNS)) {
    for (const part of listed.split(",")) {
      const column = LISTED.exec(part)?.[1];
      if (column !== undefined) {
        writes.push({ table, column });
      }
    }
  }
  // A SET list writes the statement's own table: the UPDATE's, or the INSERT's for an upsert's DO UPDATE arm.
  const target = UPDATE_TABLE.exec(text)?.[1] ?? INSERT_TABLE.exec(text)?.[1];
  if (target !== undefined) {
    for (const [, assignments = ""] of text.matchAll(SET_LIST)) {
      for (const [, column = ""] of assignments.matchAll(ASSIGNED)) {
        writes.push({ table: target, column });
      }
    }
  }
  return writes;
}

function taggedTemplates(source: SourceFile): readonly TaggedTemplateExpression[] {
  const found: TaggedTemplateExpression[] = [];
  const visit = (node: Node): boolean => {
    if (isTaggedTemplateExpression(node) && isIdentifier(node.tag)) {
      found.push(node);
    }
    return true;
  };
  walkNodes(childrenOf(source), visit);
  return found;
}

/** Record a write of every schema column a drizzle `sql` template in `file` names as written. */
export function* rawSqlWritesOf(state: GraphState, file: string): APIRequestGenerator<void> {
  const source = state.world.source(file);
  if (source === undefined || !WRITE_WORDS.test(source.text)) {
    return;
  }
  const writing = taggedTemplates(source).filter((node) => rawWrites(templateText(node)).length > 0);
  if (writing.length === 0) {
    return;
  }
  const drizzle = yield* allOf(writing.map((node) => drizzleDeclares(state.world, node.tag)));
  const tables = yield* columnsBySqlNameOf(state);
  for (const [at, node] of writing.entries()) {
    if (drizzle[at] !== true) {
      continue;
    }
    // An upsert names a column in its INSERT list and its SET list: one write at the statement.
    const keys = new Set(rawWrites(templateText(node)).flatMap(({ table, column }) => tables.get(table)?.get(column) ?? []));
    state.roleAll(keys, "write", file, node.pos);
  }
}
