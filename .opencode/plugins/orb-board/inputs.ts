// The orb-board tool inputs. A plugin is checked and shipped standalone, so it cannot import the doc tool's
// vocabularies: kinds, states, priorities and ranks are plain strings here. The CLI owns each list and refuses a
// value off it; the write tools' descriptions carry the CLI's own usage text.

/** Item ids as an array of ids, or as the CLI's `--ids` spelling: `4218-4228,4230`. */
export type IdSpec = number[] | string;

/** The board filter `board_search`, `board_view` and `board_bulk` share; each field maps to one `search` flag. */
export interface BoardFilter {
  ids?: IdSpec;
  text?: string;
  status?: string[];
  plan?: string;
  area?: string;
  lane?: string;
  priority?: string;
  challenge?: string[];
  kind?: string;
}

/** The fields `set` writes; null clears one. */
export interface BoardFields {
  status?: string;
  lane?: string | null;
  blocked?: string | null;
  priority?: string | null;
  area?: string | null;
  plan?: string | null;
  challenge?: string | null;
  override?: string | null;
}

/** One item to mint, as an `item --from` batch entry spells it. The five axes are the rank's source; a
 *  `challenge` may only sit above their band with a matching `override`. */
export interface BoardItemEntry {
  title: string;
  kind: string;
  what: string;
  why: string;
  done: string;
  scores: number[];
  challenge?: string;
  override?: string;
  priority?: string;
  area?: string;
  plan?: string;
  lane?: string;
  blocked?: string;
}

/** A plan design's section texts, keyed by the `new plan` and `edit-plan` content flags. */
export interface PlanSections {
  goal?: string;
  shape?: string;
  rejected?: string;
  coupled?: string;
  "test-plan"?: string;
}

export type LandMode = "stage" | "evidence" | "merged";
export type ViewName = "overview" | "drift" | "lane" | "order" | "path";

export interface BoardItemInput {
  items: BoardItemEntry[];
  commit?: boolean;
  check?: boolean;
  noDupCheck?: boolean;
  json?: boolean;
}

export interface BoardEditInput {
  id: number;
  title?: string;
  kind?: string;
  what?: string;
  why?: string;
  done?: string;
  evidence?: string;
  commit?: boolean;
}

export type BoardSetInput = BoardFields & { ids: number[]; commit?: boolean; scores?: number[] };
export interface BoardLandInput {
  mode: LandMode;
  ids?: number[];
  evidence?: string;
  headMerge?: boolean;
  json?: boolean;
}
export interface BoardShowInput {
  ids: IdSpec;
  brief?: boolean;
  sections?: string[];
}
export type BoardSearchInput = BoardFilter & { json?: boolean };
export type BoardViewInput = BoardFilter & { view: ViewName; by?: string; summary?: boolean };
export interface BoardStatsInput {
  days?: number;
  json?: boolean;
}
export interface BoardNextInput {
  plan?: string;
  area?: string;
  limit?: number;
}
export interface BoardBulkInput {
  filter: BoardFilter;
  set: BoardFields;
  apply?: boolean;
  ids?: number[];
  commit?: boolean;
}
export type PlanNewInput = PlanSections & { slug: string; rank: number; title?: string };
export type PlanEditInput = PlanSections & {
  slug: string;
  rank?: number;
  status?: "active" | "parked";
  blocked?: string;
  addTasks?: number[];
  removeTasks?: number[];
};

/** A doc the CLI mints by kind; every kind takes a slug and a title, and only an ADR takes the body sections. */
export interface DocNewInput {
  kind: "adr" | "law";
  slug: string;
  title?: string;
  context?: string;
  decision?: string;
  consequences?: string;
  alternatives?: string;
}
export interface DocDueInput {
  globs?: string[];
}
export interface DocReviewInput {
  targets: string[];
}
export interface DocRemoveInput {
  targets: (number | string)[];
}
export interface DocFormatInput {
  apply?: boolean;
  files?: string[];
}

/** Every tool by its effective name: the namespace and the short name (`board_item`, `doc_due`). */
export interface BoardToolInputs {
  board_item: BoardItemInput;
  board_edit: BoardEditInput;
  board_set: BoardSetInput;
  board_land: BoardLandInput;
  board_show: BoardShowInput;
  board_search: BoardSearchInput;
  board_view: BoardViewInput;
  board_stats: BoardStatsInput;
  board_next: BoardNextInput;
  board_bulk: BoardBulkInput;
  plan_new: PlanNewInput;
  plan_edit: PlanEditInput;
  doc_help: Record<string, never>;
  doc_due: DocDueInput;
  doc_review: DocReviewInput;
  doc_index: Record<string, never>;
  doc_remove: DocRemoveInput;
  doc_format: DocFormatInput;
  doc_new: DocNewInput;
}

export type BoardToolName = keyof BoardToolInputs;

/** The filter and view the pane reads; `null` is the unfiltered column. */
export interface PaneFilter {
  plan: string | null;
  status: string | null;
  lane: string | null;
  view: "board" | "stats" | "next";
}

/** The counts under every filter: the board's shape at a glance. */
export interface PaneCounts {
  open: number;
  doing: number;
  blocked: number;
}

/** What the pane draws, assembled in one server call. `changed: false` means docs/work did not move: nothing else
 *  is filled, and the pane keeps what it has. */
export interface PaneData {
  changed: boolean;
  counts: PaneCounts;
  lines: string[];
  drift: string[];
  stats: string[];
  next: string[];
  plans: string[];
  lanes: string[];
  error: string | null;
  signature: string;
}
