// What a Custom connection's two body fields accept from a paste: strict JSON, YAML (block or flow, unquoted keys,
// single quotes, trailing commas) and key=value lines, read once into the JSON the request carries. The body stays
// opaque: keys and values pass through as written, and nothing here reads one to change what the app does.

import { parseJsonText } from "@orb/kit/json";

/** `Name: value` lines read as the headers they name; a line with no colon, or no name, says nothing. */
export function parseHeaders(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(LINE_BREAK)) {
    const at = line.indexOf(":");
    if (at > 0) {
      out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return out;
}

/** Why a headers field refuses: each unreadable line is named so the fix is one edit, and the refusal says nothing was saved. */
export function headerLinesRefusal(lines: readonly string[]): string {
  const subject = lines.length === 1 ? "This line is" : "These lines are";
  return `${subject} missing a name or a colon: ${lines.map((line) => `"${line.trim()}"`).join(", ")}. Write each header as Name: value. Nothing was saved.`;
}

/** The non-blank lines {@link parseHeaders} drops, so a form can refuse them instead of saving a connection without the header. */
export function unreadableHeaderLines(raw: string): readonly string[] {
  return raw.split(LINE_BREAK).filter((line) => line.trim() !== "" && line.indexOf(":") <= 0);
}

/** A parse of pasted text: the value it reads as, or why it reads as nothing. */
// the reader's own result, read only beside it in this feature's lib.
export type PastedParse<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

const FORMATS_HINT = "Paste one JSON object, YAML (key: value, nested by indenting) or key=value lines.";
const COLON_SPACE_REASON = "Put a space after each colon, as in top_k: 40.";
const ASSIGNMENT_LINE = /^\s*([A-Za-z_][\w.-]*)\s*=(.*)$/;
const KEY_LINE = /^\s*[A-Za-z_][\w.-]*\s*(:(\s|$)|=)/;
const COMMENT_LINE = /^\s*#/;
const LINE_BREAK = /\r?\n/;

function contentLines(text: string): readonly string[] {
  return text.split(LINE_BREAK).filter((line) => line.trim() !== "" && !COMMENT_LINE.test(line));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Does this text state fields (an object, `key: value` or `key=value`) rather than one plain value? */
export function looksLikeFields(text: string): boolean {
  const first = contentLines(text)[0] ?? "";
  return text.trim().startsWith("{") || KEY_LINE.test(first);
}

// Not strict JSON is an answer, not a failure: the text goes on to the lenient reader.
function tryJson(text: string): PastedParse<unknown> {
  const value = parseJsonText(text);
  return value === undefined ? { ok: false, reason: FORMATS_HINT } : { ok: true, value };
}

// `{top_k:40}` reads in YAML as the key `top_k:40` with no value: name the fix rather than save that key.
function hasGluedColonKey(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(hasGluedColonKey);
  }
  if (!isPlainObject(value)) {
    return false;
  }
  return Object.entries(value).some(([key, child]) => (key.includes(":") && child === null) || hasGluedColonKey(child));
}

async function readYaml(text: string): Promise<PastedParse<unknown>> {
  // Loaded on first use, so the parser rides with the editor and never with the app's first load.
  const { parse } = await import("yaml");
  try {
    const value = parse(text) as unknown;
    return hasGluedColonKey(value) ? { ok: false, reason: COLON_SPACE_REASON } : { ok: true, value };
  } catch (err) {
    const first = (err instanceof Error ? err.message : String(err)).split(LINE_BREAK)[0] ?? "";
    return { ok: false, reason: `That didn't read as fields (${first}). ${FORMATS_HINT}` };
  }
}

// A value on a key=value line: JSON where it parses, a YAML flow value (`{a: 1}`, `[x, y]`) where that does, else
// the text itself.
async function readAssignedValue(raw: string): Promise<unknown> {
  const text = raw.trim();
  if (text === "") {
    return "";
  }
  const json = tryJson(text);
  if (json.ok) {
    return json.value;
  }
  const yaml = await readYaml(text);
  return yaml.ok ? yaml.value : text;
}

async function readAssignments(lines: readonly string[]): Promise<Record<string, unknown>> {
  const entries: [string, unknown][] = [];
  for (const line of lines) {
    const [, key = "", value = ""] = ASSIGNMENT_LINE.exec(line) ?? [];
    entries.push([key, await readAssignedValue(value)]);
  }
  return Object.fromEntries(entries);
}

/** Pasted text as the object of fields it states, in any of the accepted formats. */
export async function parsePastedObject(raw: string): Promise<PastedParse<Record<string, unknown>>> {
  const text = raw.trim();
  const lines = contentLines(text);
  if (lines.length > 0 && lines.every((line) => ASSIGNMENT_LINE.test(line))) {
    return { ok: true, value: await readAssignments(lines) };
  }
  const json = tryJson(text);
  const read = json.ok ? json : await readYaml(text);
  if (!read.ok) {
    return read;
  }
  return isPlainObject(read.value) ? { ok: true, value: read.value } : { ok: false, reason: `That is a single value, not fields. ${FORMATS_HINT}` };
}

/** A value as the text its field shows: a string as typed, unless it would read back as something else (`"40"`),
 *  and anything else as indented JSON, which is exactly what the request carries. */
export function fieldText(value: unknown): string {
  if (typeof value === "string" && !tryJson(value).ok) {
    return value;
  }
  return JSON.stringify(value, null, 2);
}
