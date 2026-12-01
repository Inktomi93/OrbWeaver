// The orb-board tool inputs, merged into the engine's MCP tool table so `e.tool` narrows to them. Every import of
// this file is type-only, so the engine never loads it.
//
// A plugin is checked and shipped standalone, so it cannot import the doc tool's vocabularies. Kinds, states,
// priorities and ranks are therefore plain strings here: the CLI owns each list and refuses a value off it, and
// the write tools' descriptions carry the CLI's own usage text. The section keys name the CLI's content flags.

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

declare module "claude-code" {
  interface McpToolInputs {
    "mcp__orb-board__board_item": { items: BoardItemEntry[]; commit?: boolean; check?: boolean; noDupCheck?: boolean };
    "mcp__orb-board__board_edit": {
      id: number;
      title?: string;
      kind?: string;
      what?: string;
      why?: string;
      done?: string;
      evidence?: string;
      commit?: boolean;
    };
    "mcp__orb-board__board_set": BoardFields & { ids: number[]; commit?: boolean; scores?: number[] };
    "mcp__orb-board__board_land": { mode: LandMode; ids?: number[]; evidence?: string; headMerge?: boolean };
    "mcp__orb-board__board_show": { ids: IdSpec; brief?: boolean; sections?: string[] };
    "mcp__orb-board__board_search": BoardFilter;
    "mcp__orb-board__board_view": BoardFilter & { view: ViewName; by?: string; summary?: boolean };
    "mcp__orb-board__board_stats": { days?: number };
    "mcp__orb-board__board_next": { plan?: string; area?: string; limit?: number };
    "mcp__orb-board__board_bulk": { filter: BoardFilter; set: BoardFields; apply?: boolean; ids?: number[]; commit?: boolean };
    "mcp__orb-board__plan_new": PlanSections & { slug: string; rank: number; title?: string };
    "mcp__orb-board__plan_edit": PlanSections & {
      slug: string;
      rank?: number;
      status?: "active" | "parked";
      blocked?: string;
      addTasks?: number[];
      removeTasks?: number[];
    };
  }
}
