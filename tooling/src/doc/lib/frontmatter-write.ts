// The frontmatter WRITER — the read half is `./frontmatter.ts#parseFrontmatter`.
// Every structural edit the tool makes to a document is a whole-block rewrite here: split the file into
// its block and its body, patch the fields, render the block in one canonical key order. Prose is never
// touched, which is the whole contract ("agents write prose; the tool writes structure").
import { markdownHeadings } from "../../floor/prose/markdown-structure.ts";
import { parseFrontmatter } from "./frontmatter.ts";

const FENCE = "---";
/** Canonical key order. Keys the order does not name follow, sorted. */
const KEY_ORDER: readonly string[] = [
  "kind",
  "status",
  "updated",
  "rank",
  "supersedes",
  "superseded-by",
  "priority",
  "challenge",
  "scores",
  "override",
  "area",
  "lane",
  "blocked",
  "plan",
  "evidence",
  "reviewed",
];

export interface SplitDocument {
  /** `null` when the file has no frontmatter block at all. */
  readonly fields: Readonly<Record<string, string>> | null;
  readonly body: string;
}

/** The block's fields and the bytes after it. A malformed block (no closing fence) reads as no block
 *  with the whole file as body, which the schema rules then report. */
export function splitDocument(source: string): SplitDocument {
  const parsed = parseFrontmatter(source);
  if (!parsed.present || parsed.malformed) {
    return { fields: null, body: source };
  }
  const close = source.indexOf(`\n${FENCE}\n`, FENCE.length + 1);
  return { fields: parsed.fields, body: source.slice(close + FENCE.length + 2) };
}

function rank(key: string): number {
  const index = KEY_ORDER.indexOf(key);
  return index === -1 ? KEY_ORDER.length : index;
}

export function renderFrontmatter(fields: Readonly<Record<string, string>>): string {
  const keys = Object.keys(fields).toSorted((left, right) => rank(left) - rank(right) || left.localeCompare(right));
  return `${FENCE}\n${keys.map((key) => `${key}: ${fields[key] ?? ""}`).join("\n")}\n${FENCE}\n`;
}

/** The document with `patch` applied to its block. A `null` value deletes the key. A file with no block
 *  gains one. The body's leading blank line is normalised so a rewrite never grows a gap. */
export function withFields(source: string, patch: Readonly<Record<string, string | null>>): string {
  const { fields, body } = splitDocument(source);
  const next: Record<string, string> = { ...(fields ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      Reflect.deleteProperty(next, key);
    } else {
      next[key] = value;
    }
  }
  return `${renderFrontmatter(next)}\n${body.replace(/^\n+/u, "")}`;
}

/** The document with its first `# ` heading replaced; a body with no heading is returned as given. */
export function withTitle(source: string, title: string): string {
  const heading = markdownHeadings(source).find((candidate) => candidate.depth === 1);
  if (heading === undefined) {
    return source;
  }
  const lines = source.split("\n");
  const eol = lines[heading.startLine]?.endsWith("\r") === true ? "\r" : "";
  lines.splice(heading.startLine, heading.endLine - heading.startLine + 1, `# ${title}${eol}`);
  return lines.join("\n");
}

/** The first `# ` heading of a body, or null. */
export function titleOf(body: string): string | null {
  return markdownHeadings(body).find((heading) => heading.depth === 1)?.text ?? null;
}

/** The H1 and H2 headings of a text, in order: the ones that would restructure an item if they landed in
 *  a section body. */
export function structuralHeadings(text: string): readonly string[] {
  return markdownHeadings(text)
    .filter((heading) => heading.depth <= 2)
    .map((heading) => `${"#".repeat(heading.depth)} ${heading.text}`);
}

/** The `## ` headings of a body, in order. */
export function sectionsOf(body: string): readonly string[] {
  return markdownHeadings(body)
    .filter((heading) => heading.depth === 2)
    .map((heading) => heading.text);
}

/** The line range of one `## ` section's body: the line after its heading up to the next `## ` heading (or the
 *  end). Null when the text has no such section. */
function sectionRange(text: string, lineCount: number, name: string): { readonly bodyStart: number; readonly end: number } | null {
  const sections = markdownHeadings(text).filter((candidate) => candidate.depth === 2);
  const at = sections.findIndex((candidate) => candidate.text === name);
  const found = sections[at];
  return found === undefined ? null : { bodyStart: found.endLine + 1, end: sections[at + 1]?.startLine ?? lineCount };
}

/** The text under one `## ` heading of a body, trimmed; empty when the section is absent. */
export function sectionText(body: string, name: string): string {
  const lines = body.split(/\r?\n/u);
  const range = sectionRange(body, lines.length, name);
  return range === null ? "" : lines.slice(range.bodyStart, range.end).join("\n").trim();
}

/** The document with the body of one `## ` section replaced by `text`; its heading and the other sections
 *  are untouched here (the caller's format pass may still normalise a sibling that was not canonical).
 *  Null when the document has no such section. */
export function withSectionText(source: string, name: string, text: string): string | null {
  const lines = source.split("\n");
  const range = sectionRange(source, lines.length, name);
  if (range === null) {
    return null;
  }
  return [...lines.slice(0, range.bodyStart), "", ...text.trim().split("\n"), "", ...lines.slice(range.end)].join("\n");
}
