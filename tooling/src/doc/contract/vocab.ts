// The doc tool's closed vocabularies and tree coordinates — one home, so a new frontmatter kind or
// governed tree is a single reviewed edit.

export const ADR_KIND = "adr";
export const PLAN_KIND = "plan";
/** A plan waiting on something: it carries a `blocked` wake condition in the item blocker grammar. */
export const PARKED = "parked";
export const ITEM_KINDS = ["bug", "work", "decision", "tooling"] as const;
/** The four work-item states. Any transition is legal; the `doc` tool validates only the final shape. */
export const ITEM_STATES = ["open", "doing", "blocked", "done"] as const;
/** The item fields `overview --by` groups the board by. */
export const OVERVIEW_GROUPS = ["plan", "area", "priority", "challenge", "lane"] as const;

/** The checks `pnpm doc drift` runs, in report order; `lib/drift.ts` holds one check per kind. */
export const DRIFT_KINDS = [
  "stale-doing",
  "unlanded",
  "blocker-done",
  "woken",
  "finished-plans",
  "woken-plans",
  "template-text",
  "unranked",
  "unscored",
] as const;

/** What `pnpm doc drift` prints: the lines, a count per kind, or the counts and then the lines. */
export const DRIFT_MODES = ["full", "summary", "summary-full"] as const;

/** The landing window `stats` reports when `--days` is absent. */
export const STATS_DEFAULT_DAYS = 14;
/** How many of the oldest open P1 and P2 items `stats` names per priority. */
export const STATS_OLDEST_SHOWN = 3;

/** An item's challenge rank, easiest first. `docs/law/challenge-rating.md` scores what earns each one. */
export const CHALLENGE_RANKS = ["D", "C", "B", "A", "S", "SS", "SSS"] as const;
/** The five axes a rank is scored from, in the order `--scores` spells them. */
export const CHALLENGE_AXES = ["reach", "unknowns", "risk", "proof", "coupling"] as const;
/** The ranks an override may raise an item to; the law's three override conditions. */
export const OVERRIDE_RANKS = ["S", "SS", "SSS"] as const;
/** The rubric `challenge` refusals and the help text point at. */
export const CHALLENGE_RUBRIC = "docs/law/challenge-rating.md";

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

/** The D-numbers reserved by the ledger's renumbering window; `pnpm doc new adr` never mints into it. */
export const FIRST_RESERVED_RULING = 79;
export const LAST_RESERVED_RULING = 105;

/** The trees the `doc` tool governs, checked by `ops/check.ts`. The formatter owns them too
 *  (`ops/format.ts`). One home for the four paths. */
export const DOC_TOOL_TREES = { adr: "docs/adr/", plans: "docs/plans/", work: "docs/work/", law: "docs/law/" } as const;
export const DOC_TOOL_TREE_PREFIXES: readonly string[] = Object.values(DOC_TOOL_TREES);

/** The instruction files `.claude/rules/writing.md` governs beside the docs; the writing rules alone run over
 *  their Markdown (`ops/check.ts`). A trailing `/` marks a tree. `.claude/` is never one: it holds the worktrees. */
export const INSTRUCTION_PATHS: readonly string[] = ["AGENTS.md", ".claude/agents/", ".claude/rules/", ".claude/skills/"];
