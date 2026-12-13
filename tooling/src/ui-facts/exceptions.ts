// The checked-in exceptions: a site the report leaves out, each with the ruling that permits it. An entry without a citation is refused.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { UsageError } from "../floor/cli/run-tool.ts";
import type { Site } from "./sites.ts";

const EXCEPTIONS_FILE = "tooling/src/ui-facts/exceptions.json";

/** A ruling cites a decision id (`D336`) or a law or ADR document path. */
const CITATION = /\bD\d+\b|docs\/(?:law|adr)\/[\w.-]+\.md/u;

export interface ExceptionEntry {
  readonly kind: string;
  /** A repository path, or `path:line`. */
  readonly at: string;
  readonly ruling: string;
}

// The file is authored beside this reader, so every key is declared and a misspelt one refuses.
const exceptionsFileSchema = z.strictObject({ entries: z.array(z.unknown()).optional() });
const exceptionEntrySchema = z.strictObject({ kind: z.string(), at: z.string(), ruling: z.string().regex(CITATION) });

export function parseExceptions(text: string): readonly ExceptionEntry[] {
  const entries = exceptionsFileSchema.parse(JSON.parse(text)).entries ?? [];
  return entries.map((entry, index) => {
    const parsed = exceptionEntrySchema.safeParse(entry);
    if (!parsed.success) {
      throw new UsageError(`${EXCEPTIONS_FILE} entry ${index}: kind, at and a ruling that cites a D-number or a docs/law or docs/adr path are required`);
    }
    return parsed.data;
  });
}

export function loadExceptions(root: string): readonly ExceptionEntry[] {
  return parseExceptions(readFileSync(join(root, EXCEPTIONS_FILE), "utf8"));
}

export function isExcepted(site: Site, entries: readonly ExceptionEntry[]): boolean {
  return entries.some((entry) => entry.kind === site.kind && (entry.at === site.path || entry.at === `${site.path}:${site.line}`));
}
