// doc's shapes: the governed-tree snapshot the pure rules judge, the work item,
// and the closed command union the cli dispatches on. A new verb is a new arm here plus its handler.
import type { CHALLENGE_AXES, CHALLENGE_RANKS, DRIFT_KINDS, DRIFT_MODES, ITEM_KINDS, ITEM_STATES, OVERRIDE_RANKS, OVERVIEW_GROUPS } from "./vocab.ts";

export type ItemKind = (typeof ITEM_KINDS)[number];
export type ItemState = (typeof ITEM_STATES)[number];
export type ChallengeRank = (typeof CHALLENGE_RANKS)[number];
/** One score per axis, in {@link CHALLENGE_AXES} order: five integers from 0 to 3. */
export type ChallengeScores = readonly [number, number, number, number, number];
export type ChallengeAxis = (typeof CHALLENGE_AXES)[number];
export type OverrideRank = (typeof OVERRIDE_RANKS)[number];
export type OverviewGroup = (typeof OVERVIEW_GROUPS)[number];
export type DriftKind = (typeof DRIFT_KINDS)[number];

/** One document's frontmatter block, as `lib/frontmatter.ts#parseFrontmatter` reads it. */
export interface Frontmatter {
  readonly present: boolean;
  readonly malformed: boolean;
  readonly fields: Readonly<Record<string, string>>;
  readonly errors: readonly string[];
}

/** A git step that failed, in git's own words. */
export interface GitFailure {
  readonly ok: false;
  readonly reason: string;
}

/** A commit that reached history but failed after it, and could not be undone because HEAD moved on. Its
 *  paths must stay as written: HEAD holds them. */
interface StrandedCommit extends GitFailure {
  readonly stranded: { readonly sha: string; readonly head: string };
}

/** How a commit ended: the new `HEAD`, git's own words, or a commit stranded in history. */
export type CommitOutcome = { readonly ok: true; readonly sha: string } | GitFailure | StrandedCommit;

/** What a write touched, and among those paths the ones it brought into existence. A failed commit deletes only
 *  `created`: a path the pre-write snapshot never saw is not proof the write made it, since another process may
 *  have. */
export interface WrittenPaths {
  readonly written: readonly string[];
  readonly created: readonly string[];
}

/** How staging paths in the checkout's real index ended. */
export type StageOutcome = { readonly ok: true } | GitFailure;

/** One line of a text file that cites the doc at `target`, by its path or, for an ADR, by `D<n>`. */
export interface CitingLine {
  readonly path: string;
  /** 1-based. */
  readonly line: number;
  readonly target: string;
  readonly text: string;
}

/** An item file a retitle moved: the name that went and the name that arrived. */
export interface RenamedItem {
  readonly from: string;
  readonly to: string;
}

/** One tracked markdown file under a tree the tool governs, with its bytes. */
export interface GovernedDoc {
  readonly path: string;
  readonly source: string;
}

/** A top-level entry of `docs/`, for the allowed-folders rule. */
export interface DocsRootEntry {
  readonly name: string;
  readonly directory: boolean;
}

/** Everything the pure rules read, resolved once per run by `ops/tree.ts`. */
export interface DocTree {
  readonly root: readonly DocsRootEntry[];
  readonly docs: readonly GovernedDoc[];
  /** EVERY file under the governed trees, markdown or not, so a stray or a nested file is judged. */
  readonly files: readonly string[];
  /** The `evidence` commits of done items that git proves reachable from `main`. */
  readonly evidenceOnMain: ReadonlySet<string>;
}

/** The closed blocker vocabulary. A wake condition names a repository path and the presence that wakes
 *  the item; there is deliberately no command form, because a committed doc must never run a shell. */
export type Blocker =
  | { readonly kind: "owner" }
  | { readonly kind: "on"; readonly id: number }
  | { readonly kind: "wake"; readonly presence: "path" | "gone"; readonly path: string };

/** The content flags per minted kind: one per section an author fills at mint time, spelled `--<flag>` on
 *  the command line and `<flag>` in a `--from` batch file. `lib/templates.ts` binds each to its section. */
export const ITEM_SECTION_FLAGS = ["what", "why", "done"] as const;
export const ADR_SECTION_FLAGS = ["context", "decision", "consequences", "alternatives"] as const;
export const PLAN_SECTION_FLAGS = ["goal", "shape", "rejected", "coupled", "test-plan"] as const;
/** `edit` also replaces Evidence, which a mint never carries: it is filled once the work has landed. */
export const ITEM_EDIT_FLAGS = [...ITEM_SECTION_FLAGS, "evidence"] as const;
export type ItemSectionFlag = (typeof ITEM_SECTION_FLAGS)[number];
export type ItemEditFlag = (typeof ITEM_EDIT_FLAGS)[number];
export type AdrSectionFlag = (typeof ADR_SECTION_FLAGS)[number];
export type PlanSectionFlag = (typeof PLAN_SECTION_FLAGS)[number];

/** The authored text per section. An absent section keeps its template prompt. */
export type SectionContent<F extends string> = { readonly [K in F]?: string };

/** The text an item is minted with: every authored section, so a mint cannot leave one to its prompt. */
export type ItemContent = { readonly [K in ItemSectionFlag]: string };

/** One item to mint. `lane` makes it `doing`, `blocked` makes it `blocked`, neither leaves it `open`. A
 *  `null` challenge is what a missing `--challenge` parses to; the mint refuses it. */
export interface NewItemInput {
  readonly title: string;
  readonly kind: ItemKind;
  readonly priority: string | null;
  readonly area: string | null;
  readonly plan: string | null;
  readonly lane: string | null;
  readonly blocked?: string | null;
  readonly challenge: ChallengeRank | null;
  /** The five axis scores as written; a mint with scores derives the rank they earn. */
  readonly scores: string | null;
  /** The rank an override raises the band to; refused unless it sits above the band. */
  readonly override: ChallengeRank | null;
  readonly content: ItemContent;
}

/** One ADR or plan to mint; a null title derives from the slug. */
export interface NewDocInput<F extends string> {
  readonly slug: string;
  readonly title: string | null;
  readonly content?: SectionContent<F>;
}

/** A plan also takes its place in the work order. */
export interface NewPlanInput extends NewDocInput<PlanSectionFlag> {
  readonly rank: number;
}

/** A plan design's section rewrite: the texts to replace, and a new rank or null to keep the rank. */
export interface PlanEditInput {
  readonly slug: string;
  readonly sections: SectionContent<PlanSectionFlag>;
  readonly rank: number | null;
}

/** One document write judged by the pre-write check: `from` is where the doc lives now, `doc` where and
 *  what it will be (a different path is a rename). */
export interface DocEdit {
  readonly from: string;
  readonly doc: GovernedDoc;
}

/** A parsed work item. Optional fields are `null` when absent; the state's companions are checked by
 *  `lib/items.ts#itemShapeProblems`, never at parse. */
export interface WorkItem {
  readonly id: number;
  readonly path: string;
  readonly title: string;
  readonly kind: ItemKind;
  readonly state: ItemState;
  readonly updated: string;
  readonly priority: string | null;
  /** As written: `lib/items.ts#itemShapeProblems` refuses a value outside {@link CHALLENGE_RANKS}. */
  readonly challenge: string | null;
  /** The five axis scores as written (`3,2,0,1,3`), or null. The rank must earn at least their band. */
  readonly scores: string | null;
  /** The override rank that raised the band, or null: when set, `challenge` must equal it and sit above the band. */
  readonly override: string | null;
  readonly area: string | null;
  /** The EXACT branch name the lane works on; `drift` matches it against the live worktrees. */
  readonly lane: string | null;
  readonly blocked: string | null;
  readonly plan: string | null;
  readonly evidence: string | null;
  readonly reviewed: string | null;
}

/** The fields a transition may set. `null` clears a field; `undefined` leaves it alone. `kind` and `title`
 *  are never cleared; a new title renames the item's file. */
export interface ItemPatch {
  readonly state?: ItemState;
  readonly kind?: ItemKind;
  readonly title?: string;
  readonly priority?: string | null;
  readonly challenge?: ChallengeRank | null;
  /** The five axis scores, canonically spelled; `null` clears them and leaves the rank alone. */
  readonly scores?: string | null;
  /** The override that raises the band; cleared alone it leaves a rank above the band, which the check refuses. */
  readonly override?: ChallengeRank | null;
  readonly area?: string | null;
  readonly lane?: string | null;
  readonly blocked?: string | null;
  readonly plan?: string | null;
  readonly evidence?: string | null;
  readonly reviewed?: string | null;
}

/** A governed doc's index-facing summary. */
export interface DocSummary {
  readonly path: string;
  readonly title: string;
  readonly kind: string;
  readonly status: string;
  readonly supersededBy: string | null;
  /** A plan's place in the work order; null on every other kind and on a plan whose rank is not a positive whole number. */
  readonly rank: number | null;
}

/** What `pnpm doc due` reads per doc: the review date and the repository paths the body cites. */
export interface DescribedDoc {
  readonly path: string;
  readonly updated: string;
  readonly describes: readonly string[];
}

/** A plan's lifecycle facts: `blocked` is the wake condition a `parked` plan carries, in the item
 *  blocker grammar. */
export interface PlanState {
  readonly path: string;
  readonly slug: string;
  readonly status: string;
  readonly blocked: string | null;
  /** The plan's place in the work order; null when the design carries no positive whole number. */
  readonly rank: number | null;
}

/** The git facts `pnpm doc drift` judges, resolved once by `ops/tree.ts` so the rule is pure. */
export interface DriftFacts {
  readonly items: readonly WorkItem[];
  readonly plans: readonly PlanState[];
  /** Branch names of every worktree beyond the main checkout. */
  readonly worktreeBranches: readonly string[];
  /** Branch names not merged into `main`. */
  readonly unmergedBranches: readonly string[];
  /** `Closes:` ids per `main` commit carrying that trailer, across the whole branch, newest first. An id
   *  still open on the tree is dropped unless the commit's own tree holds today's file for it. */
  readonly closedOnMain: readonly { readonly sha: string; readonly ids: readonly number[] }[];
  /** Items whose What, Why or Done when text is still its template prompt, with the sections concerned. */
  readonly templateItems: readonly { readonly id: number; readonly flags: readonly ItemSectionFlag[] }[];
  /** Items whose wake condition the tree meets, by id. */
  readonly wokenItems: ReadonlySet<number>;
  /** Parked plans whose wake condition the tree meets, by slug. */
  readonly wokenPlans: ReadonlySet<string>;
}

/** The states `overview --status` can name; `done` is a count-only column. */
export type OverviewState = Exclude<ItemState, "done">;

/** An empty list and a null field leave the board unfiltered on that field. `text` keeps the items whose file
 *  holds every one of its words, in any letter case. `ids` keeps the items with one of those ids. */
export interface OverviewFilter {
  readonly ids: readonly number[];
  readonly states: readonly OverviewState[];
  readonly area: string | null;
  readonly plan: string | null;
  readonly challenges: readonly ChallengeRank[];
  readonly lane: string | null;
  readonly priority: string | null;
  readonly kind: ItemKind | null;
  readonly text: string | null;
}

/** How a mint reports and what it does besides writing: `commit` commits the write, `check` judges the text rules and
 *  writes nothing, `dupCheck` lists the open items a new title resembles, `json` prints one JSON object. */
export interface MintOutput {
  readonly commit: boolean;
  readonly check: boolean;
  readonly dupCheck: boolean;
  readonly json: boolean;
}

/** What `show` prints per item: the whole file, one line, or only the named sections (item edit flags). */
export type ShowView = { readonly mode: "file" } | { readonly mode: "brief" } | { readonly mode: "sections"; readonly sections: readonly ItemEditFlag[] };

/** `drift` prints its lines; `summary` prints a count per kind; `summary-full` prints the counts and then the lines. */
export type DriftMode = (typeof DRIFT_MODES)[number];

export type DocCommand =
  | { readonly kind: "help"; readonly text: string }
  | { readonly kind: "new-adr"; readonly slug: string; readonly title: string | null; readonly content: SectionContent<AdrSectionFlag> }
  | {
      readonly kind: "new-plan";
      readonly slug: string;
      readonly title: string | null;
      readonly rank: number;
      readonly content: SectionContent<PlanSectionFlag>;
    }
  | { readonly kind: "new-law"; readonly slug: string; readonly title: string | null }
  | { readonly kind: "item"; readonly input: NewItemInput; readonly output: MintOutput }
  | { readonly kind: "item-batch"; readonly from: string; readonly output: MintOutput }
  | {
      readonly kind: "status";
      readonly status: string;
      readonly paths: readonly string[];
      readonly by: string | null;
      readonly docKind: string | null;
      readonly blocked: string | null;
    }
  | { readonly kind: "remove"; readonly targets: readonly string[] }
  | { readonly kind: "set"; readonly ids: readonly number[]; readonly patch: ItemPatch; readonly commit: boolean }
  | { readonly kind: "edit"; readonly id: number; readonly sections: SectionContent<ItemEditFlag>; readonly commit: boolean }
  | ({ readonly kind: "edit-plan" } & PlanEditInput)
  | { readonly kind: "show"; readonly ids: readonly number[]; readonly view: ShowView }
  | { readonly kind: "path"; readonly ids: readonly number[] }
  | { readonly kind: "land"; readonly ids: readonly number[]; readonly evidence: string; readonly json: boolean }
  | { readonly kind: "land-stage"; readonly ids: readonly number[]; readonly json: boolean }
  | { readonly kind: "land-merged"; readonly headMerge: boolean; readonly json: boolean }
  | { readonly kind: "index" }
  | { readonly kind: "review"; readonly patterns: readonly string[] }
  | { readonly kind: "due"; readonly patterns: readonly string[] }
  | { readonly kind: "overview"; readonly filter: OverviewFilter; readonly by: OverviewGroup | null }
  | { readonly kind: "search"; readonly filter: OverviewFilter; readonly json: boolean }
  | { readonly kind: "drift"; readonly mode: DriftMode }
  | { readonly kind: "stats"; readonly days: number; readonly json: boolean }
  | { readonly kind: "next"; readonly plan: string | null; readonly area: string | null; readonly limit: number | null }
  | { readonly kind: "format"; readonly write: boolean; readonly files: readonly string[] };
