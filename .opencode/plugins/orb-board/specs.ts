// Each tool's description and JSON schema. Values are not enumerated here: the write tools' descriptions carry the
// CLI's own usage text, and the CLI refuses a value off its vocabulary.

const str = (description: string) => ({ type: "string", description }) as const;
const nullable = (description: string) => ({ type: ["string", "null"], description }) as const;
const idList = (description: string) => ({ type: "array", items: { type: "integer", minimum: 1 }, minItems: 1, description }) as const;
const strings = (description: string) => ({ type: "array", items: { type: "string" }, description }) as const;
const whole = (description: string) => ({ type: "integer", minimum: 1, description }) as const;

const IDS_SCHEMA = {
  oneOf: [{ type: "array", items: { type: "integer", minimum: 1 }, minItems: 1 }, { type: "string" }],
  description: "Item ids: an array, or the CLI's spelling with ranges, such as 4218-4228,4230.",
} as const;

const COMMIT_SCHEMA = {
  type: "boolean",
  description:
    "Pass --commit: commit this write plus every other uncommitted docs/work change. The CLI refuses it during a merge, with a staged landing, or with an uncommitted doc outside docs/work.",
} as const;

const SCORES_SCHEMA = {
  type: "array",
  minItems: 5,
  maxItems: 5,
  items: { type: "integer", minimum: 0, maximum: 3 },
  description:
    "The five axes in order (reach, unknowns, risk, proof, coupling), 0..3. The CLI derives the challenge rank from their band; a challenge named above that band is the override. Pass --scores.",
} as const;

const FILTER = {
  text: str("Words that must all appear in the item file, any letter case (search only)."),
  status: strings("States to keep: open, doing, blocked."),
  plan: str("Plan slug."),
  area: str("Area."),
  lane: str("Exact lane branch name."),
  priority: str("Priority, P0..P3."),
  challenge: strings("Challenge ranks to keep, D..SSS."),
  kind: str("Item kind."),
  ids: IDS_SCHEMA,
} as const;

const FIELDS = {
  status: str("New state: open, doing or blocked. done is reached by board_land."),
  lane: nullable("Exact lane branch name; null clears it."),
  blocked: nullable("Blocker: owner, on <id>, wake path <path>, wake gone <path>; null clears it."),
  priority: nullable("P0..P3; null clears it."),
  area: nullable("Area; null clears it."),
  plan: nullable("Plan slug; null clears it."),
  challenge: nullable("Challenge rank D..SSS; must equal the band the axes earn or the override. Null clears it."),
  override: nullable("S, SS or SSS: raises the band the axes earn, and needs the axes. Null clears it."),
} as const;

const PLAN_SECTIONS = {
  goal: str("Goal section text."),
  shape: str("Shape section text."),
  rejected: str("Rejected section text."),
  coupled: str("Coupled sites section text."),
  "test-plan": str("Test plan section text."),
} as const;

/** A spec's namespace prefixes its effective tool name: `board_item`, `doc_due`. */
export type Namespace = "board" | "plan" | "doc";

interface ToolSpecLike {
  readonly name: string;
  readonly namespace: Namespace;
  readonly write: boolean;
  readonly description: string;
  readonly input: object;
}

export const TOOLS = [
  {
    name: "item",
    namespace: "board",
    write: true,
    description:
      "Mint one or more work items in one all-or-nothing write (pnpm doc item --from -). Every item needs title, kind, scores, what, why and done; challenge and override are optional. check: true judges every text rule and writes nothing, with a fix hint per refusal. A title like an item on the board warns; noDupCheck skips it.",
    input: {
      type: "object",
      properties: {
        items: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              title: str("Item title."),
              kind: str("bug, work, decision or tooling."),
              what: str("What section: the change, in a sentence."),
              why: str("Why section: the symptom or the ruling behind it."),
              done: str("Done when section: the observable bar a verifier can check."),
              scores: SCORES_SCHEMA,
              challenge: str("Optional rank D..SSS; must equal the band the axes earn, or the override."),
              override: str("Optional S, SS or SSS: raises the band the axes earn."),
              priority: str("P0..P3."),
              area: str("Area."),
              plan: str("Plan slug."),
              lane: str("Exact lane branch name; makes the item doing."),
              blocked: str("Blocker; makes the item blocked."),
            },
            required: ["title", "kind", "what", "why", "done", "scores"],
          },
        },
        commit: COMMIT_SCHEMA,
        check: { type: "boolean", description: "Pass --check: judge the text rules, write nothing, hint each fix. Takes no commit." },
        noDupCheck: { type: "boolean", description: "Pass --no-dup-check: skip the duplicate-title warning." },
        json: { type: "boolean", description: "Pass --json: print the new ids as an object instead of a line." },
      },
      required: ["items"],
    },
  },
  {
    name: "edit",
    namespace: "board",
    write: true,
    description: "Change one item: its title or kind (pnpm doc set) and its What, Why, Done when or Evidence text (pnpm doc edit).",
    input: {
      type: "object",
      properties: {
        id: { type: "integer", minimum: 1 },
        title: str("New title; renames the file. The CLI refuses commit with a retitle."),
        kind: str("bug, work, decision or tooling."),
        what: str("New What text."),
        why: str("New Why text."),
        done: str("New Done when text."),
        evidence: str("New Evidence text."),
        commit: COMMIT_SCHEMA,
      },
      required: ["id"],
    },
  },
  {
    name: "set",
    namespace: "board",
    write: true,
    description: "Move many items at once: state, lane, blocker, priority, area, plan, challenge, or the five axis scores that earn it (pnpm doc set <ids>).",
    input: { type: "object", properties: { ids: idList("Item ids."), ...FIELDS, scores: SCORES_SCHEMA, commit: COMMIT_SCHEMA }, required: ["ids"] },
  },
  {
    name: "land",
    namespace: "board",
    write: true,
    description:
      "Land items. mode stage: land <ids> --stage for your own commit. mode evidence: land <ids> --evidence <sha>. mode merged: land --merged [--head-merge].",
    input: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["stage", "evidence", "merged"] },
        ids: idList("Item ids (stage and evidence)."),
        evidence: str("The commit on main that holds the work (mode evidence)."),
        headMerge: { type: "boolean", description: "mode merged only: HEAD is the merge commit." },
        json: { type: "boolean", description: "Pass --json: print the landed ids as an object." },
      },
      required: ["mode"],
    },
  },
  {
    name: "show",
    namespace: "board",
    write: false,
    description: "Print each item file in full under its path (pnpm doc show). brief: one line per item. sections: only those sections.",
    input: {
      type: "object",
      properties: {
        ids: IDS_SCHEMA,
        brief: { type: "boolean", description: "One line per item: id, state, priority, challenge, area, lane, plan, title." },
        sections: strings("Only these sections: what, why, done, evidence."),
      },
      required: ["ids"],
    },
  },
  {
    name: "search",
    namespace: "board",
    write: false,
    description:
      "Find items by words in their file and by field filters (pnpm doc search). One line per item with its state; json: true prints the parsed items instead.",
    input: {
      type: "object",
      properties: {
        ...FILTER,
        json: { type: "boolean", description: "Pass --json: print the parsed items, not lines. Filter on these instead of grepping text." },
      },
    },
  },
  {
    name: "view",
    namespace: "board",
    write: false,
    description:
      "Board views. overview: the columns, or grouped with by (plan, area, priority, challenge, lane). drift: what needs action; summary counts each kind. lane: one lane, or every doing item by lane. order: the plan work order. path: the file path of each item in ids.",
    input: {
      type: "object",
      properties: {
        view: { type: "string", enum: ["overview", "drift", "lane", "order", "path"] },
        by: str("overview only: plan, area, priority, challenge or lane."),
        summary: { type: "boolean", description: "drift only: a count per drift kind instead of the lines." },
        ...FILTER,
      },
      required: ["view"],
    },
  },
  {
    name: "stats",
    namespace: "board",
    write: false,
    description:
      "Board counts (pnpm doc stats): status by priority, plan, challenge and lane, the unranked count, the oldest open P1 and P2 items, item age and landings per day from git history.",
    input: {
      type: "object",
      properties: { days: whole("The landing window in days."), json: { type: "boolean", description: "Pass --json: the counts as an object." } },
    },
  },
  {
    name: "next",
    namespace: "board",
    write: false,
    description: "Open, unblocked, ranked items in plan order, then priority, then id (pnpm doc next). Items of a parked plan wait.",
    input: { type: "object", properties: { plan: str("Plan slug."), area: str("Area."), limit: whole("At most this many items.") } },
  },
  {
    name: "bulk",
    namespace: "board",
    write: true,
    description:
      "Apply one set over every item a filter matches. Without apply it is a dry run: the matched ids, each field change and the exact command. Apply with apply: true and the ids the dry run printed.",
    input: {
      type: "object",
      properties: {
        filter: { type: "object", properties: FILTER },
        set: { type: "object", properties: FIELDS },
        apply: { type: "boolean" },
        ids: idList("apply only: the ids the dry run matched; a different match refuses."),
        commit: COMMIT_SCHEMA,
      },
      required: ["filter", "set"],
    },
  },
  {
    name: "new",
    namespace: "plan",
    write: true,
    description: "Mint a plan design at docs/plans/<slug>/design.md (pnpm doc new plan). Commit a plan by hand: the board commit covers docs/work only.",
    input: {
      type: "object",
      properties: { slug: str("Lowercase hyphenated slug."), rank: { type: "integer", minimum: 1 }, title: str("Plan title."), ...PLAN_SECTIONS },
      required: ["slug", "rank"],
    },
  },
  {
    name: "edit",
    namespace: "plan",
    write: true,
    description:
      "Change a plan: replace design sections or the rank (pnpm doc edit-plan), move it active or parked (pnpm doc status), and add or remove items from its tasks.md (pnpm doc set --plan).",
    input: {
      type: "object",
      properties: {
        slug: str("Plan slug."),
        rank: { type: "integer", minimum: 1 },
        status: { type: "string", enum: ["active", "parked"] },
        blocked: str("parked only: the wake condition."),
        addTasks: idList("Item ids to put in this plan."),
        removeTasks: idList("Item ids to take out of this plan."),
        ...PLAN_SECTIONS,
      },
      required: ["slug"],
    },
  },
  {
    name: "help",
    namespace: "doc",
    write: false,
    description: "Print the doc CLI's usage: every verb and its flags (pnpm doc help).",
    input: { type: "object", properties: {} },
  },
  {
    name: "due",
    namespace: "doc",
    write: false,
    description: "List docs whose cited code changed since their review (pnpm doc due), so a citation nobody re-read shows up. globs narrow the set.",
    input: { type: "object", properties: { globs: strings("Paths or globs to check; every living doc by default.") } },
  },
  {
    name: "review",
    namespace: "doc",
    write: true,
    description: "Mark docs reviewed today (pnpm doc review <path|glob…>). Run it after you have read and re-attested their citations.",
    input: { type: "object", properties: { targets: strings("Docs to mark reviewed: paths or globs.") }, required: ["targets"] },
  },
  {
    name: "index",
    namespace: "doc",
    write: true,
    description: "Regenerate the generated indexes (pnpm doc index): the plans work order and the other generated tables.",
    input: { type: "object", properties: {} },
  },
  {
    name: "remove",
    namespace: "doc",
    write: true,
    description:
      "Delete governed docs nothing cites (pnpm doc remove), by item id or by path; a plan goes by its design.md. The CLI refuses a doc something still cites.",
    input: {
      type: "object",
      properties: {
        targets: {
          type: "array",
          minItems: 1,
          items: { oneOf: [{ type: "integer", minimum: 1 }, { type: "string" }] },
          description: "Item ids and/or repo paths to delete.",
        },
      },
      required: ["targets"],
    },
  },
  {
    name: "format",
    namespace: "doc",
    write: true,
    description:
      "Write or list compact markdown (pnpm doc format). Without apply it is --check: it lists what would change and writes nothing. apply: true is --write.",
    input: {
      type: "object",
      properties: {
        apply: { type: "boolean", description: "Pass --write instead of --check." },
        files: strings("Files to format; every living docs tree by default."),
      },
    },
  },
  {
    name: "new",
    namespace: "doc",
    write: true,
    description:
      "Mint a decision record at docs/adr/<slug>.md or a law doc at docs/law/<slug>.md (pnpm doc new adr|law). An ADR takes its body sections; a law takes a title.",
    input: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["adr", "law"] },
        slug: str("Lowercase hyphenated slug."),
        title: str("Doc title."),
        context: str("adr only: Context section text."),
        decision: str("adr only: Decision section text."),
        consequences: str("adr only: Consequences section text."),
        alternatives: str("adr only: Alternatives section text."),
      },
      required: ["kind", "slug"],
    },
  },
] as const satisfies readonly ToolSpecLike[];

export type ToolSpec = (typeof TOOLS)[number];
/** The effective tool name: namespace plus short name. */
export const effectiveName = (spec: ToolSpec): string => `${spec.namespace}_${spec.name}`;
/** The effective names of the tools that write the board; every other tool only reads it. */
export const WRITE_NAMES: ReadonlySet<string> = new Set(TOOLS.filter((spec) => spec.write).map(effectiveName));
