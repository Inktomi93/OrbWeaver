// `pnpm unwired graph-sites --provenance`: where each site and text-only line came from (the commit that last wrote the
// line, with the board ids its message closes or refers to) and what surrounds it.
//
// - Blame runs once per file, one `-L` range per asked line, never once per line, with BLAME_POOL files at a time: each
//   file is its own process, so they run side by side. The trailers come from one `git show` over every distinct commit.
//   A line the working tree changed since the last commit names no commit.
// - Blame walks past sweeps (SWEEP_REASONS) with `--ignore-revs-file`, so a line a codemod, a format pass or a merge
//   last touched names the commit that wrote it. `--no-ignore-sweeps` names the sweep instead.
// - The context window comes from the file text the caller already holds or reads once per file, never from git.

import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { MS_PER_SECOND } from "@orb/kit/time";
import { execGit, repoGitEnvironment } from "../../floor/git/git.ts";

/** The commit that last wrote a line. `closes` and `refs` are the values of its `Closes:` and `Refs:` trailers. */
export interface Origin {
  readonly sha: string;
  readonly date: string;
  readonly subject: string;
  readonly closes: readonly string[];
  readonly refs: readonly string[];
}

/** A hit's origin (null for a line no commit wrote), its enclosing symbol path where the program holds its file, and
 *  the lines around it, its own included. */
export interface Provenance {
  readonly origin: Origin | null;
  readonly scope: string | null;
  readonly context: readonly string[];
}

/** The lines `--context` takes on each side of a hit by default. */
export const DEFAULT_CONTEXT = 2;

// Blame names a line the working tree changed with this all-zero commit.
const UNCOMMITTED = /^0+$/u;
const HEADER = /^([0-9a-f]{40}) \d+ (\d+)/u;
// Files blamed at once.
const BLAME_POOL = 8;
const BLAME_BUFFER = 268_435_456;
const runFile = promisify(execFile);
// Fields of one `git show -s` record, and the records: unit and record separators, which no message holds.
const FIELD = "\u001f";
const RECORD = "\u001e";
const TRAILER_SPLIT = /[\s,]+/u;

interface Blamed {
  readonly sha: string;
  readonly time: number;
  readonly subject: string;
}

// Each asked line's commit, from one porcelain blame of the file. Porcelain prints a commit's headers only at its first
// line, so later lines of the same commit carry the header line alone. `-M -C` follows a line a move or a copy carried.
async function blameFile(root: string, file: string, lines: readonly number[], ignoreFile: string | null): Promise<ReadonlyMap<number, Blamed>> {
  const ranges = [...new Set(lines)].toSorted((a, b) => a - b).flatMap((line) => ["-L", `${String(line)},${String(line)}`]);
  const args = ["blame", "--porcelain", "-M", "-C", ...(ignoreFile === null ? [] : ["--ignore-revs-file", ignoreFile]), ...ranges, "--", file];
  // execFile, not the niced spawn door: that door lays its environment over the ambient one, which would bring back the
  // `GIT_*` redirects repoGitEnvironment drops. A failure rejects with git's own stderr.
  const run = await runFile("git", args, { cwd: root, env: repoGitEnvironment(), maxBuffer: BLAME_BUFFER, encoding: "utf8" });
  const commits = new Map<string, { time: number; subject: string }>();
  const byLine = new Map<number, string>();
  let current: { time: number; subject: string } | null = null;
  for (const row of run.stdout.split("\n")) {
    const header = HEADER.exec(row);
    if (header !== null) {
      const [, sha = "", line = "0"] = header;
      byLine.set(Number(line), sha);
      current = commits.getOrInsertComputed(sha, () => ({ time: 0, subject: "" }));
    } else if (current !== null && row.startsWith(AUTHOR_TIME)) {
      current.time = Number(row.slice(AUTHOR_TIME.length));
    } else if (current !== null && row.startsWith(SUMMARY)) {
      current.subject = row.slice(SUMMARY.length);
    }
  }
  return new Map([...byLine].map(([line, sha]) => [line, { sha, ...(commits.get(sha) ?? { time: 0, subject: "" }) }] as const));
}

const AUTHOR_TIME = "author-time ";
const SUMMARY = "summary ";

const values = (field: string | undefined): readonly string[] => (field ?? "").split(TRAILER_SPLIT).filter((value) => value !== "");

/** Why a commit is a sweep blame walks past: a merge; a message that names a codemod; more files than the threshold;
 *  or a format pass, by a `style` subject or one that names Biome, Prettier or formatting. */
export const SWEEP_REASONS = ["merge", "codemod", "wide", "format"] as const;
export type SweepReason = (typeof SWEEP_REASONS)[number];

/** A commit blame walked past, and why. */
export interface Sweep {
  readonly sha: string;
  readonly subject: string;
  readonly why: SweepReason;
}

const CODEMOD_MESSAGE = /\bcodemod/iu;
const FORMAT_SUBJECT = /^style\b|\b(?:biome|prettier|format(?:s|ted|ting)?)\b/iu;
// git's shortstat line opens with one space: ` 3 files changed, 9 insertions(+)`.
const FILES_CHANGED = /^ (\d+) files? changed/mu;

interface CommitFacts {
  readonly subject: string;
  readonly closes: readonly string[];
  readonly refs: readonly string[];
  readonly sweep: SweepReason | null;
}

// What one record of `commitFacts` says about its commit.
function factsOf(fields: readonly string[], wide: number): readonly [string, CommitFacts] {
  const [sha = "", parents = "", subject = "", closes, refs, body = "", stat = ""] = fields;
  const files = Number(FILES_CHANGED.exec(stat)?.[1] ?? "0");
  const reasons: readonly (readonly [SweepReason, boolean])[] = [
    ["merge", parents.trim().split(" ").length > 1],
    ["codemod", CODEMOD_MESSAGE.test(body)],
    ["wide", files > wide],
    ["format", FORMAT_SUBJECT.test(subject)],
  ];
  const sweep = reasons.find(([, holds]) => holds)?.[0] ?? null;
  return [sha, { subject, closes: values(closes), refs: values(refs), sweep }];
}

// Each commit's subject, `Closes:` and `Refs:` trailer values and sweep reason, from one `git show` over all of them:
// the format, then the shortstat git prints after it.
function commitFacts(root: string, shas: readonly string[], wide: number): ReadonlyMap<string, CommitFacts> {
  if (shas.length === 0) {
    return new Map();
  }
  const trailer = (key: string): string => `%(trailers:key=${key},valueonly=true,separator=%x2C)`;
  const format = `${RECORD}%H${FIELD}%P${FIELD}%s${FIELD}${trailer("Closes")}${FIELD}${trailer("Refs")}${FIELD}%B${FIELD}`;
  const out = execGit(root, ["show", "--shortstat", `--format=${format}`, ...shas]);
  return new Map(
    out
      .split(RECORD)
      .filter((record) => record.trim() !== "")
      .map((record) => factsOf(record.split(FIELD), wide)),
  );
}

/** How `originsOf` treats sweeps: walk past them, and the file count above which a commit is one. */
export interface BlameOptions {
  readonly ignoreSweeps: boolean;
  readonly wide: number;
}

/** The file count above which a commit is a sweep, by default. */
export const DEFAULT_SWEEP_FILES = 50;

// Blame each file once with all its lines, BLAME_POOL files at a time.
async function blameAll(
  root: string,
  byFile: readonly (readonly [string, readonly { readonly line: number }[]])[],
  ignoreFile: string | null,
  into: Map<string, Blamed>,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let at = next++; at < byFile.length; at = next++) {
      const [file, hits] = byFile[at] ?? ["", []];
      for (const [line, origin] of await blameFile(
        root,
        file,
        hits.map(({ line: number }) => number),
        ignoreFile,
      )) {
        into.set(`${file}:${String(line)}`, origin);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(BLAME_POOL, byFile.length) }, worker));
}

/** Each asked `file:line`'s origin, blamed once per tracked file, the files blamed and left untracked, and the sweeps
 *  blame walked past. An untracked file's lines, like a line changed since the last commit, have no origin. Sweeps are
 *  found among the commits blame names, then those files are blamed again past them, until no line lands on a new
 *  sweep: the history is never read whole. */
export async function originsOf(
  root: string,
  asked: readonly { readonly file: string; readonly line: number }[],
  options: BlameOptions,
): Promise<{
  readonly origins: ReadonlyMap<string, Origin | null>;
  readonly files: number;
  readonly untracked: number;
  readonly sweeps: readonly Sweep[];
}> {
  const grouped = [...Map.groupBy(asked, ({ file }) => file)];
  // Blame refuses a path no commit holds; a file the program reads off the disk before its first commit has no origin.
  const tracked = trackedOf(
    root,
    grouped.map(([file]) => file),
  );
  const byFile = grouped.filter(([file]) => tracked.has(file));
  const blamed = new Map<string, Blamed>();
  const facts = new Map<string, CommitFacts>();
  const sweeps = new Map<string, Sweep>();
  const scratch = mkdtempSync(join(tmpdir(), "graph-sites-blame-"));
  try {
    let pending: readonly (readonly [string, readonly { readonly line: number }[]])[] = byFile;
    let ignoreFile: string | null = null;
    while (pending.length > 0) {
      await blameAll(root, pending, ignoreFile, blamed);
      const unseen = [...new Set([...blamed.values()].map(({ sha }) => sha))].filter((sha) => !(UNCOMMITTED.test(sha) || facts.has(sha)));
      for (const [sha, fact] of commitFacts(root, unseen, options.wide)) {
        facts.set(sha, fact);
      }
      const fresh = options.ignoreSweeps ? unseen.filter((sha) => (facts.get(sha)?.sweep ?? null) !== null) : [];
      for (const sha of fresh) {
        const { subject = "", sweep } = facts.get(sha) ?? {};
        sweeps.set(sha, { sha, subject, why: sweep ?? "wide" });
      }
      ignoreFile = join(scratch, "ignore-revs");
      writeFileSync(ignoreFile, [...sweeps.keys()].join("\n"));
      const landed = new Set(fresh);
      pending = byFile.filter(([file, hits]) => hits.some(({ line }) => landed.has(blamed.get(`${file}:${String(line)}`)?.sha ?? "")));
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const origins = new Map(
    asked.map(({ file, line }) => {
      const at = `${file}:${String(line)}`;
      const found = blamed.get(at);
      const fact = found === undefined ? undefined : facts.get(found.sha);
      if (found === undefined || fact === undefined) {
        return [at, null] as const;
      }
      const origin: Origin = {
        sha: found.sha,
        date: new Date(found.time * MS_PER_SECOND).toISOString(),
        subject: found.subject,
        closes: fact.closes,
        refs: fact.refs,
      };
      return [at, origin] as const;
    }),
  );
  return { origins, files: byFile.length, untracked: grouped.length - byFile.length, sweeps: [...sweeps.values()] };
}

// The asked files git tracks, in one `git ls-files`.
function trackedOf(root: string, files: readonly string[]): ReadonlySet<string> {
  return files.length === 0
    ? new Set()
    : new Set(
        execGit(root, ["ls-files", "-z", "--", ...files])
          .split("\0")
          .filter(Boolean),
      );
}

/** The window of `width` lines on each side of 1-based `line` in `text`, the line itself included. */
export function windowOf(text: string, line: number, width: number): readonly string[] {
  const lines = text.split("\n");
  return lines.slice(Math.max(0, line - 1 - width), line + width);
}

/** A file's text for context windows: the program's own when it holds the file, else read once from disk. */
export class FileTexts {
  readonly #root: string;
  readonly #read = new Map<string, string>();
  readonly #held: (file: string) => string | undefined;

  constructor(root: string, held: (file: string) => string | undefined) {
    this.#root = root;
    this.#held = held;
  }

  textOf(file: string): string {
    const held = this.#held(file);
    if (held !== undefined) {
      return held;
    }
    const known = this.#read.get(file);
    if (known !== undefined) {
      return known;
    }
    const text = readFileSync(join(this.#root, file), "utf8");
    this.#read.set(file, text);
    return text;
  }
}
