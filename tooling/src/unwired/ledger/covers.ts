// The checks that hold the ledger's deliberate covers (ledger.ts `CoverEntry`) to the tree. A cover is stale when its
// file, home or member is gone from the tree (staleCovers, which every consuming scan reports and fails on in a tree
// that holds the ledger), when an earlier cover already excuses every row it could, or when it excuses no row in any
// consuming scan (excusedNothing). That check reads each consumer's report and judges those one root wrote, at HEAD or
// at a commit only prose separates from it. A skipped consumer may be the one scan that applies a cover, so with any
// report skipped a cover no judged report applied is unjudged, never stale. Each cover's cite resolves through the
// comment cite grammar (tests/tooling/doc/comment-path-citations.repo.int.test.ts).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { runGit } from "../../floor/git/git.ts";
import { NativeWorld } from "../engine/native.ts";
import { spelledMembers, topLevelDeclarations } from "./declared-names.ts";
import type { Cover, CoverEntry } from "./ledger.ts";
import { coverExcuses, coverOf } from "./ledger.ts";

const STALE_KINDS = ["file-gone", "home-gone", "member-gone", "shadowed", "excuses-nothing"] as const;
/** `file-gone`: no file at the cover's path, or a directory that holds none. `home-gone`: the file declares no top-level
 *  binding of the home's name. `member-gone`: the home's own declaration names no such member. `shadowed`: an earlier
 *  cover excuses every row this one could, so this one never applies. `excuses-nothing`: no consuming scan's report
 *  applied the cover. */
type StaleCoverKind = (typeof STALE_KINDS)[number];

/** A cover the ledger must drop or repoint. */
export interface StaleCover {
  readonly entry: string;
  readonly stale: StaleCoverKind;
}

const holdsFile = (path: string): boolean =>
  existsSync(path) && statSync(path).isDirectory() && readdirSync(path, { recursive: true, withFileTypes: true }).some((item) => item.isFile());

// Whether `earlier` excuses every row `later` could: the split takes the first match, so such a cover never applies.
function shadows(first: Cover, second: Cover): boolean {
  if ("directory" in first) {
    return ("directory" in second ? second.directory : second.file).startsWith(first.directory);
  }
  if ("directory" in second || first.file !== second.file) {
    return false;
  }
  return second.member === null
    ? first.member === null && first.home === second.home
    : coverExcuses(first, { file: second.file, home: second.home, member: second.member });
}

// Each listed home's declarations in one parsed file, as the member names each spells (null where it spells none).
type HomeMembers = ReadonlyMap<string, readonly (ReadonlySet<string> | null)[]>;

/** The covers whose file, home or member the tree at `root` no longer declares, and the covers an earlier one
 *  shadows. Every listed file is parsed alone through the TypeScript 7 compiler in one batch. */
export function staleCovers(root: string, entries: readonly CoverEntry[]): readonly StaleCover[] {
  const covers = entries.map(({ key }) => ({ key, part: coverOf(key) }));
  const parts = covers.map(({ part }) => part);
  const files = parts.flatMap((part) => ("directory" in part ? [] : [part.file]));
  // Each parse answers for every listed home name: the read runs before its lease ends, without the file's name.
  const homes = new Set(parts.flatMap((part) => ("directory" in part ? [] : [part.home])));
  const texts = new Map(files.flatMap((file) => (existsSync(join(root, file)) ? [[file, readFileSync(join(root, file), "utf8")] as const] : [])));
  const parsed: ReadonlyMap<string, HomeMembers> =
    texts.size === 0
      ? new Map()
      : NativeWorld.readTexts(root, texts, (source) => {
          // one pass over the file's top-level declarations, grouped by the name each binds
          const listed = topLevelDeclarations(source).filter(([name]) => homes.has(name));
          return new Map(
            [...Map.groupBy(listed, ([name]) => name)].map(([home, named]) => [home, named.map(([, declaration]) => spelledMembers(declaration))]),
          );
        });
  return covers.flatMap(({ key, part }, index): StaleCover[] => {
    if (parts.slice(0, index).some((earlier) => shadows(earlier, part))) {
      return [{ entry: key, stale: "shadowed" }];
    }
    if ("directory" in part) {
      return holdsFile(join(root, part.directory)) ? [] : [{ entry: key, stale: "file-gone" }];
    }
    const declared = parsed.get(part.file);
    if (declared === undefined) {
      return [{ entry: key, stale: "file-gone" }];
    }
    const spelled = declared.get(part.home) ?? [];
    if (spelled.length === 0) {
      return [{ entry: key, stale: "home-gone" }];
    }
    const { member } = part;
    const gone = member !== null && spelled.every((names) => names !== null && !names.has(member));
    return gone ? [{ entry: key, stale: "member-gone" }] : [];
  });
}

/** What a consuming scan records beside its report: the tree it read and the covers it applied. */
export interface CoverRun {
  readonly root: string;
  readonly head: string;
  readonly applied: readonly string[];
}

/** A consumer's report as the excused-nothing check reads it: its path, and its run block, or null for none. */
export interface ConsumerReport {
  readonly path: string;
  readonly run: CoverRun | null;
}

// Prose no scan reads: a commit that changes only these leaves every report's findings as they were.
const PROSE_DIRECTORY = "docs/";
const PROSE_EXTENSION = ".md";

// Whether every file that differs between two commits is prose; false when either commit is unknown to the root.
function onlyProseBetween(root: string, from: string, to: string): boolean {
  const diff = runGit(root, ["diff", "--name-only", "--no-renames", from, to]);
  return diff.status === 0 && diff.stdout.split("\n").every((file) => file === "" || file.startsWith(PROSE_DIRECTORY) || file.endsWith(PROSE_EXTENSION));
}

const SKIP_REASONS = ["no-run", "other-root", "head-moved"] as const;
/** Why a consumer report is not judged. `no-run`: the report is missing or carries no run block. `other-root`: another
 *  root wrote it. `head-moved`: its HEAD differs from the current one by more than prose. */
type SkipReason = (typeof SKIP_REASONS)[number];

/** A consumer report the excused-nothing check did not judge, and why. */
export interface SkippedReport {
  readonly path: string;
  readonly why: SkipReason;
}

/** Judge the reports that qualify. With every report judged, a cover none applied is stale; with any skipped, it is
 *  `unjudged` instead, and `skipped` names each report left out. */
export function excusedNothing(
  entries: readonly CoverEntry[],
  reports: readonly ConsumerReport[],
  current: { readonly root: string; readonly head: string },
): { readonly stale: readonly StaleCover[]; readonly unjudged: readonly string[]; readonly skipped: readonly SkippedReport[] } {
  const skipOf = (run: CoverRun | null): SkipReason | null => {
    if (run === null) {
      return "no-run";
    }
    if (run.root !== current.root) {
      return "other-root";
    }
    return run.head === current.head || onlyProseBetween(current.root, run.head, current.head) ? null : "head-moved";
  };
  const skipped: SkippedReport[] = [];
  const applied = new Set<string>();
  for (const { path, run } of reports) {
    const why = skipOf(run);
    if (why === null) {
      for (const entry of run?.applied ?? []) {
        applied.add(entry);
      }
    } else {
      skipped.push({ path, why });
    }
  }
  const idle = entries.map(({ key }) => key).filter((key) => !applied.has(key));
  return skipped.length === 0
    ? { stale: idle.map((entry) => ({ entry, stale: "excuses-nothing" })), unjudged: [], skipped }
    : { stale: [], unjudged: idle, skipped };
}
