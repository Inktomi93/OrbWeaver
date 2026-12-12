// THE structural Markdown reader: headings and the tables under them, read from the parsed tree and never
// from line shapes. A reader that splits a doc on a heading's literal line, matches `^## ` or counts cells
// from the right end of a row breaks when the doc is reshaped (a fence the scan misjudges, a setext heading,
// a column inserted); a reader on this tree holds. `mdast`'s own types are a transitive dependency of
// `remark`, not one `tooling/` declares, so the tree is read through the structural slice below.
import { remark } from "remark";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";

interface MarkdownPosition {
  readonly line?: number | undefined;
  readonly offset?: number | undefined;
}

interface MarkdownTreeNode {
  readonly type: string;
  readonly depth?: number | undefined;
  readonly ordered?: boolean | null | undefined;
  readonly start?: number | null | undefined;
  readonly children?: readonly MarkdownTreeNode[];
  readonly position?: { readonly start?: MarkdownPosition | undefined; readonly end?: MarkdownPosition | undefined } | undefined;
}

// Same flavour the formatter writes (`tooling/src/doc/ops/format.ts`): a YAML block is frontmatter, a pipe
// table is a table.
const processor = remark().use(remarkFrontmatter, ["yaml"]).use(remarkGfm, { singleTilde: false });

/** One heading outside code: its depth (1 to 6), its inline source text, and the zero-based lines it spans. A
 *  setext heading spans two lines, so `endLine` is where a section body begins. */
export interface MarkdownHeading {
  readonly depth: number;
  readonly text: string;
  readonly startLine: number;
  readonly endLine: number;
}

/** A heading and the numbers of the top-level ordered-list items in its own section, each as the reader counts it:
 *  the list's first number plus the item's place in the list. */
export interface MarkdownSection {
  readonly heading: MarkdownHeading;
  readonly numberedItems: readonly number[];
}

/** A pipe table: the header cells and each body row's cells, as source text with inline markup kept, and the
 *  inline code spans each body cell holds. */
export interface MarkdownTable {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly rowCode: readonly (readonly (readonly string[])[])[];
}

/** A heading to find: its depth and its text, whole or by pattern (a numbered title such as `6. Domain map`). */
export interface MarkdownHeadingMatch {
  readonly depth: number;
  readonly text: string | RegExp;
}

// Parsing is the cost, and the governed docs are read by several checks that each want one derived list. One parse
// yields every list, remembered by its source; a tree is far larger than its lists, so only the lists outlive
// the call and the last tree is kept for the table read.
const MEMO_LIMIT = 4096;
let lastSource: string | null = null;
let lastBlocks: readonly MarkdownTreeNode[] = [];

interface DocumentFacts {
  readonly headings: readonly MarkdownHeading[];
  readonly codeLines: ReadonlySet<number>;
  readonly literalLines: ReadonlySet<number>;
  readonly links: readonly { readonly line: number; readonly url: string }[];
  readonly sections: readonly MarkdownSection[];
}

const factsMemo = new Map<string, DocumentFacts>();

function factsOf(source: string): DocumentFacts {
  const known = factsMemo.get(source);
  if (known !== undefined) {
    return known;
  }
  const blocks = blocksOf(source);
  const codeLines = new Set<number>();
  const literalLines = new Set<number>();
  const links: { line: number; url: string }[] = [];
  for (const node of blocks) {
    collectBlockLines(node, "code", codeLines);
    collectBlockLines(node, "yaml", literalLines);
    collectLinks(node, links);
  }
  for (const line of codeLines) {
    literalLines.add(line);
  }
  // A block whose closing fence is missing is malformed data, not prose: the schema rules report it, and it
  // owns the rest of the file.
  if (source.startsWith("---\n") && !literalLines.has(0)) {
    for (let line = 0; line < source.split("\n").length; line += 1) {
      literalLines.add(line);
    }
  }
  const headings = blocks.filter((node) => node.type === "heading").map((node) => headingOf(source, node));
  const sections = sectionsOfBlocks(source, blocks);
  if (factsMemo.size >= MEMO_LIMIT) {
    factsMemo.clear();
  }
  const facts = { headings, codeLines, literalLines, links, sections };
  factsMemo.set(source, facts);
  return facts;
}

function blocksOf(source: string): readonly MarkdownTreeNode[] {
  if (source !== lastSource) {
    lastBlocks = processor.parse(source).children;
    lastSource = source;
  }
  return lastBlocks;
}

function offsetsOf(node: MarkdownTreeNode): { readonly start: number; readonly end: number } | null {
  const start = node.position?.start?.offset;
  const end = node.position?.end?.offset;
  return start === undefined || end === undefined ? null : { start, end };
}

/** The source text of a node's content: from its first child to its last, so a heading's `#` markers and a
 *  cell's pipes stay out and its inline code keeps its backticks. */
function contentOf(source: string, node: MarkdownTreeNode): string {
  const first = node.children?.at(0);
  const last = node.children?.at(-1);
  const from = first === undefined ? null : offsetsOf(first);
  const to = last === undefined ? null : offsetsOf(last);
  return from === null || to === null ? "" : source.slice(from.start, to.end).trim();
}

function lineOf(position: MarkdownPosition | undefined): number {
  // A parsed node always carries its position; the zero keeps the lookup total without a second path.
  return (position?.line ?? 1) - 1;
}

function headingOf(source: string, node: MarkdownTreeNode): MarkdownHeading {
  return {
    depth: node.depth ?? 1,
    text: contentOf(source, node),
    startLine: lineOf(node.position?.start),
    endLine: lineOf(node.position?.end),
  };
}

/** Every heading that sits at the top level of the document, in order. A `#` line inside a code fence, an
 *  indented block or a quote is not one. */
export function markdownHeadings(source: string): readonly MarkdownHeading[] {
  return factsOf(source).headings;
}

function inlineCodeIn(node: MarkdownTreeNode & { readonly value?: unknown }, into: string[]): string[] {
  if (node.type === "inlineCode" && typeof node.value === "string") {
    into.push(node.value);
  }
  for (const child of node.children ?? []) {
    inlineCodeIn(child, into);
  }
  return into;
}

function tableOf(source: string, node: MarkdownTreeNode): MarkdownTable {
  const rows = node.children ?? [];
  const cellsOf = (row: MarkdownTreeNode): readonly MarkdownTreeNode[] => row.children ?? [];
  const [head, ...body] = rows;
  return {
    header: (head === undefined ? [] : cellsOf(head)).map((cell) => contentOf(source, cell)),
    rows: body.map((row) => cellsOf(row).map((cell) => contentOf(source, cell))),
    rowCode: body.map((row) => cellsOf(row).map((cell) => inlineCodeIn(cell, []))),
  };
}

const headingMatches = (source: string, node: MarkdownTreeNode, heading: MarkdownHeadingMatch): boolean => {
  if (node.type !== "heading" || node.depth !== heading.depth) {
    return false;
  }
  const text = contentOf(source, node);
  return typeof heading.text === "string" ? text === heading.text : heading.text.test(text);
};

/** The blocks of a heading's section. By default the section ends at the next heading of any depth, so a table
 *  under a subheading belongs to the subheading; `nested` ends it at the next heading of the same or a shallower
 *  depth, so the subsections are part of it. Nothing when no heading matches. */
function sectionBlocks(source: string, heading: MarkdownHeadingMatch, nested: boolean): readonly MarkdownTreeNode[] {
  const blocks = blocksOf(source);
  const opens = blocks.findIndex((node) => headingMatches(source, node, heading));
  if (opens < 0) {
    return [];
  }
  const rest = blocks.slice(opens + 1);
  const closes = rest.findIndex((node) => node.type === "heading" && (!nested || (node.depth ?? 1) <= heading.depth));
  return closes < 0 ? rest : rest.slice(0, closes);
}

/** The tables a heading's section holds; see `sectionBlocks` for where the section ends. */
export function sectionTables(source: string, heading: MarkdownHeadingMatch, nested = false): readonly MarkdownTable[] {
  return sectionBlocks(source, heading, nested)
    .filter((node) => node.type === "table")
    .map((node) => tableOf(source, node));
}

/** Every inline code span in a heading's section, subsections included, in document order. */
export function sectionInlineCode(source: string, heading: MarkdownHeadingMatch): readonly string[] {
  return sectionBlocks(source, heading, true).flatMap((node) => inlineCodeIn(node, []));
}

function sectionsOfBlocks(source: string, blocks: readonly MarkdownTreeNode[]): readonly MarkdownSection[] {
  const sections: { heading: MarkdownHeading; numberedItems: number[] }[] = [];
  for (const node of blocks) {
    if (node.type === "heading") {
      sections.push({ heading: headingOf(source, node), numberedItems: [] });
    } else if (node.type === "list" && node.ordered === true) {
      const first = node.start ?? 1;
      sections.at(-1)?.numberedItems.push(...(node.children ?? []).map((_, at) => first + at));
    }
  }
  return sections;
}

function collectBlockLines(node: MarkdownTreeNode, type: "yaml" | "code", into: Set<number>): void {
  if (node.type === type) {
    const end = lineOf(node.position?.end);
    for (let line = lineOf(node.position?.start); line <= end; line += 1) {
      into.add(line);
    }
    return;
  }
  for (const child of node.children ?? []) {
    collectBlockLines(child, type, into);
  }
}

/** The zero-based lines a frontmatter block or a code block covers, at any nesting depth: a fence inside a
 *  list item or a quote counts, a four-backtick fence holding three-backtick lines is one block, and an
 *  unclosed fence runs to the end. These lines hold data or quoted code, never prose. */
export function literalBlockLines(source: string): ReadonlySet<number> {
  return factsOf(source).literalLines;
}

interface MarkdownLinkNode extends MarkdownTreeNode {
  readonly url?: unknown;
}

function collectLinks(node: MarkdownLinkNode, into: { line: number; url: string }[]): void {
  if ((node.type === "link" || node.type === "image" || node.type === "definition") && typeof node.url === "string") {
    into.push({ line: lineOf(node.position?.start), url: node.url });
  }
  for (const child of node.children ?? []) {
    collectLinks(child, into);
  }
}

/** Every link, image and reference definition target in the document, with the zero-based line it starts on.
 *  A target in a code span or block is not a link, so it never appears. */
export function markdownLinks(source: string): readonly { readonly line: number; readonly url: string }[] {
  return factsOf(source).links;
}

/** Every heading with the numbered items of its own section, in order. */
export function markdownSections(source: string): readonly MarkdownSection[] {
  return factsOf(source).sections;
}

/** The zero-based lines a code block covers, at any nesting depth, frontmatter not included. */
export function codeBlockLines(source: string): ReadonlySet<number> {
  return factsOf(source).codeLines;
}
