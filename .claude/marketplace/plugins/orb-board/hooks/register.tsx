// orb-board: model tools and a /board pane over the work board. Every read and write is one call of the doc CLI
// (tooling/src/doc/cli.ts), and every refusal reaches the model as the CLI printed it.
//
// Lanes never change the board: the write tools are not offered to a subagent's loop, and a subagent's call of
// one is refused at the call as well, because a plugin's own `$.tool.call` and a resumed loop are not offers.
// biome-ignore lint/correctness/noUndeclaredDependencies: `claude-code` is the engine's virtual module for mods, provided at load, never an npm package.
import type { EngineInterface, McpToolInputs, Register, ToolSpec } from "claude-code";
// biome-ignore lint/correctness/noUndeclaredDependencies: `claude-code` is the engine's virtual module for mods, provided at load, never an npm package.
import { atom, read, update } from "claude-code";
import type { BoardPane } from "../types/index.js";
import type { BoardFields, BoardFilter, IdSpec, LandMode, PlanSections } from "./inputs.ts";

// ── Tool input to `pnpm doc` argv, one builder per verb. The CLI parses, validates and refuses; a builder only
// spells what the input names, so a field the input leaves out never reaches the command line.

const COMMIT = "--commit";
// `set` reads `-` as "clear this field".
const CLEAR = "-";
const PLAN_FLAGS = ["goal", "shape", "rejected", "coupled", "test-plan"] as const satisfies readonly (keyof PlanSections)[];

const flag = (name: string, value: string | undefined): string[] => (value === undefined ? [] : [`--${name}`, value]);
const list = (name: string, values: readonly string[] | undefined): string[] =>
  values === undefined || values.length === 0 ? [] : [`--${name}`, values.join(",")];
const commitFlag = (on: boolean | undefined): string[] => (on === true ? [COMMIT] : []);
const switchFlag = (name: string, on: boolean | undefined): string[] => (on === true ? [`--${name}`] : []);
/** An id array joins into the CLI's `--ids` list; a string is already its spelling (`4218-4228,4230`). */
const idSpec = (ids: IdSpec | undefined): string | undefined => (Array.isArray(ids) ? ids.join(",") : ids);

/** The filter flags `overview` and `search` share; `text` is only `search`'s, as its positional words. */
function filterArgs(filter: BoardFilter): string[] {
  return [
    ...list("status", filter.status),
    ...flag("plan", filter.plan),
    ...flag("area", filter.area),
    ...flag("lane", filter.lane),
    ...flag("priority", filter.priority),
    ...list("challenge", filter.challenge),
    ...flag("kind", filter.kind),
    ...flag("ids", idSpec(filter.ids)),
  ];
}

function searchArgv(filter: BoardFilter, json: boolean): string[] {
  return ["search", ...(filter.text === undefined ? [] : [filter.text]), ...filterArgs(filter), ...(json ? ["--json"] : [])];
}

/** `set <ids> [state] --field value…`; a null field is cleared. `scores` spells the five axes in one `--scores`. */
function setArgv(ids: readonly number[], fields: BoardFields, on?: boolean, scores?: readonly number[]): string[] {
  const field = (name: keyof BoardFields & string): string[] => {
    const value = fields[name];
    return value === undefined ? [] : [`--${name}`, value ?? CLEAR];
  };
  return [
    "set",
    ...ids.map(String),
    ...(fields.status === undefined ? [] : [fields.status]),
    ...field("lane"),
    ...field("blocked"),
    ...field("priority"),
    ...field("area"),
    ...field("plan"),
    ...field("challenge"),
    ...field("override"),
    ...(scores === undefined ? [] : ["--scores", scores.join(",")]),
    ...commitFlag(on),
  ];
}

/** Every mint goes through `item --from -`: the batch rides on standard input, one item or many. `check` judges the
 *  text rules and writes nothing; `noDupCheck` skips the duplicate warning. */
function itemArgv(input: { commit?: boolean; check?: boolean; noDupCheck?: boolean }): string[] {
  return ["item", "--from", "-", ...commitFlag(input.commit), ...switchFlag("check", input.check), ...switchFlag("no-dup-check", input.noDupCheck)];
}

/** `show`: an id array is positional, a range string is `--ids`; `brief` and `sections` pick the narrower views. */
function showArgv(input: { ids: IdSpec; brief?: boolean; sections?: readonly string[] }): string[] {
  const ids = Array.isArray(input.ids) ? input.ids.map(String) : ["--ids", input.ids];
  return ["show", ...ids, ...switchFlag("brief", input.brief), ...list("sections", input.sections)];
}

/** `path`: the ids of items whose files to print. */
function pathArgv(ids: IdSpec): string[] {
  return ["path", ...(Array.isArray(ids) ? ids.map(String) : ["--ids", ids])];
}

function nextArgv(input: { plan?: string; area?: string; limit?: number }): string[] {
  return ["next", ...flag("plan", input.plan), ...flag("area", input.area), ...flag("limit", input.limit === undefined ? undefined : String(input.limit))];
}

function statsArgv(input: { days?: number }): string[] {
  return ["stats", ...flag("days", input.days === undefined ? undefined : String(input.days))];
}

function editArgv(id: number, sections: { what?: string; why?: string; done?: string; evidence?: string }, on?: boolean): string[] {
  return [
    "edit",
    String(id),
    ...flag("what", sections.what),
    ...flag("why", sections.why),
    ...flag("done", sections.done),
    ...flag("evidence", sections.evidence),
    ...commitFlag(on),
  ];
}

/** `set <id> --title --kind`: what an item is, beside the text `edit` writes. */
function identityArgv(id: number, identity: { title?: string; kind?: string }, on?: boolean): string[] {
  return ["set", String(id), ...flag("title", identity.title), ...flag("kind", identity.kind), ...commitFlag(on)];
}

function landArgv(input: { mode: LandMode; ids?: readonly number[]; evidence?: string; headMerge?: boolean }): string[] {
  const ids = (input.ids ?? []).map(String);
  switch (input.mode) {
    case "stage":
      return ["land", ...ids, "--stage"];
    case "evidence":
      return ["land", ...ids, "--evidence", ...(input.evidence === undefined ? [] : [input.evidence])];
    case "merged":
      return ["land", "--merged", ...(input.headMerge === true ? ["--head-merge"] : [])];
    default:
      return assertNever(input.mode);
  }
}

const planFlags = (sections: PlanSections): string[] => PLAN_FLAGS.flatMap((name) => flag(name, sections[name]));

function planNewArgv(input: PlanSections & { slug: string; rank: number; title?: string }): string[] {
  return ["new", "plan", input.slug, "--rank", String(input.rank), ...flag("title", input.title), ...planFlags(input)];
}

function planEditArgv(input: PlanSections & { slug: string; rank?: number }): string[] {
  return ["edit-plan", input.slug, ...planFlags(input), ...(input.rank === undefined ? [] : ["--rank", String(input.rank)])];
}

/** `status <status> <design.md>`: a plan's lifecycle is a doc status, moved by path. */
function planStatusArgv(slug: string, status: string, blocked?: string): string[] {
  return ["status", status, planDesign(slug), ...flag("blocked", blocked)];
}

const planDesign = (slug: string): string => `docs/plans/${slug}/design.md`;

// ── Each tool's description and JSON schema. `Schema<T>` holds a schema's properties to its input type in
// hooks/inputs.ts, so a field added there without a schema entry fails tsc. Values are not enumerated here:
// the write tools' descriptions carry the CLI's own usage text, and the CLI refuses a value off its vocabulary.

type Json = NonNullable<ToolSpec["inputSchema"]>;
type RequiredKeys<T> = { [K in keyof T]-?: undefined extends T[K] ? never : K }[keyof T];
interface Schema<T> {
  type: "object";
  properties: { [K in keyof T]-?: Json };
  required: readonly RequiredKeys<T>[];
}
type Input<S extends string> = McpToolInputs[`mcp__orb-board__${S}` & keyof McpToolInputs];

const str = (description: string): Json => ({ type: "string", description });
const nullable = (description: string): Json => ({ type: ["string", "null"], description });
const idList = (description: string): Json => ({ type: "array", items: { type: "integer", minimum: 1 }, minItems: 1, description });
const strings = (description: string): Json => ({ type: "array", items: { type: "string" }, description });
const whole = (description: string): Json => ({ type: "integer", minimum: 1, description });
const IDS_SCHEMA: Json = {
  oneOf: [{ type: "array", items: { type: "integer", minimum: 1 }, minItems: 1 }, { type: "string" }],
  description: "Item ids: an array, or the CLI's spelling with ranges, such as 4218-4228,4230.",
};
const COMMIT_SCHEMA: Json = {
  type: "boolean",
  description:
    "Pass --commit: commit this write plus every other uncommitted docs/work change. The CLI refuses it during a merge, with a staged landing, or with an uncommitted doc outside docs/work.",
};
const SCORES_SCHEMA: Json = {
  type: "array",
  minItems: 5,
  maxItems: 5,
  items: { type: "integer", minimum: 0, maximum: 3 },
  description:
    "The five axes in order (reach, unknowns, risk, proof, coupling), 0..3. The CLI derives the challenge rank from their band; a challenge named above that band is the override. Pass --scores.",
};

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
} as const satisfies Schema<Input<"board_search">>["properties"];

const FIELDS = {
  status: str("New state: open, doing or blocked. done is reached by board_land."),
  lane: nullable("Exact lane branch name; null clears it."),
  blocked: nullable("Blocker: owner, on <id>, wake path <path>, wake gone <path>; null clears it."),
  priority: nullable("P0..P3; null clears it."),
  area: nullable("Area; null clears it."),
  plan: nullable("Plan slug; null clears it."),
  challenge: nullable("Challenge rank D..SSS; must equal the band the axes earn or the override. Null clears it."),
  override: nullable("S, SS or SSS: raises the band the axes earn, and needs the axes. Null clears it."),
} as const satisfies Schema<Input<"board_bulk">["set"]>["properties"];

const PLAN_SECTIONS = {
  goal: str("Goal section text."),
  shape: str("Shape section text."),
  rejected: str("Rejected section text."),
  coupled: str("Coupled sites section text."),
  "test-plan": str("Test plan section text."),
} as const;

const TOOLS = [
  {
    name: "board_item",
    description:
      "Mint one or more work items in one all-or-nothing write (pnpm doc item --from -). Every item needs title, kind, scores, what, why and done; challenge and override are optional. check: true judges every text rule and writes nothing, with a fix hint per refusal. A title like an item on the board warns; noDupCheck skips it.",
    inputSchema: {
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
      },
      required: ["items"],
    } satisfies Schema<Input<"board_item">>,
  },
  {
    name: "board_edit",
    description: "Change one item: its title or kind (pnpm doc set) and its What, Why, Done when or Evidence text (pnpm doc edit).",
    inputSchema: {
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
    } satisfies Schema<Input<"board_edit">>,
  },
  {
    name: "board_set",
    description: "Move many items at once: state, lane, blocker, priority, area, plan, challenge, or the five axis scores that earn it (pnpm doc set <ids>).",
    inputSchema: {
      type: "object",
      properties: { ids: idList("Item ids."), ...FIELDS, scores: SCORES_SCHEMA, commit: COMMIT_SCHEMA },
      required: ["ids"],
    } satisfies Schema<Input<"board_set">>,
  },
  {
    name: "board_land",
    description:
      "Land items. mode stage: land <ids> --stage for your own commit. mode evidence: land <ids> --evidence <sha>. mode merged: land --merged [--head-merge].",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["stage", "evidence", "merged"] },
        ids: idList("Item ids (stage and evidence)."),
        evidence: str("The commit on main that holds the work (mode evidence)."),
        headMerge: { type: "boolean", description: "mode merged only: HEAD is the merge commit." },
      },
      required: ["mode"],
    } satisfies Schema<Input<"board_land">>,
  },
  {
    name: "board_show",
    description: "Print each item file in full under its path (pnpm doc show). brief: one line per item. sections: only those sections.",
    inputSchema: {
      type: "object",
      properties: {
        ids: IDS_SCHEMA,
        brief: { type: "boolean", description: "One line per item: id, state, priority, challenge, area, lane, plan, title." },
        sections: strings("Only these sections: what, why, done, evidence."),
      },
      required: ["ids"],
    } satisfies Schema<Input<"board_show">>,
  },
  {
    name: "board_search",
    description: "Find items by words in their file and by field filters (pnpm doc search). One line per item with its state.",
    inputSchema: { type: "object", properties: FILTER, required: [] } satisfies Schema<Input<"board_search">>,
  },
  {
    name: "board_view",
    description:
      "Board views. overview: the columns, or grouped with by (plan, area, priority, challenge, lane). drift: what needs action; summary counts each kind. lane: one lane, or every doing item by lane. order: the plan work order. path: the file path of each item in ids.",
    inputSchema: {
      type: "object",
      properties: {
        view: { type: "string", enum: ["overview", "drift", "lane", "order", "path"] },
        by: str("overview only: plan, area, priority, challenge or lane."),
        summary: { type: "boolean", description: "drift only: a count per drift kind instead of the lines." },
        ...FILTER,
      },
      required: ["view"],
    } satisfies Schema<Input<"board_view">>,
  },
  {
    name: "board_stats",
    description:
      "Board counts (pnpm doc stats): status by priority, plan, challenge and lane, the unranked count, the oldest open P1 and P2 items, item age and landings per day from git history.",
    inputSchema: { type: "object", properties: { days: whole("The landing window in days.") }, required: [] } satisfies Schema<Input<"board_stats">>,
  },
  {
    name: "board_next",
    description: "Open, unblocked, ranked items in plan order, then priority, then id (pnpm doc next). Items of a parked plan wait.",
    inputSchema: {
      type: "object",
      properties: { plan: str("Plan slug."), area: str("Area."), limit: whole("At most this many items.") },
      required: [],
    } satisfies Schema<Input<"board_next">>,
  },
  {
    name: "board_bulk",
    description:
      "Apply one set over every item a filter matches. Without apply it is a dry run: the matched ids, each field change and the exact command. Apply with apply: true and the ids the dry run printed.",
    inputSchema: {
      type: "object",
      properties: {
        filter: { type: "object", properties: FILTER },
        set: { type: "object", properties: FIELDS },
        apply: { type: "boolean" },
        ids: idList("apply only: the ids the dry run matched; a different match refuses."),
        commit: COMMIT_SCHEMA,
      },
      required: ["filter", "set"],
    } satisfies Schema<Input<"board_bulk">>,
  },
  {
    name: "plan_new",
    description: "Mint a plan design at docs/plans/<slug>/design.md (pnpm doc new plan). Commit a plan by hand: the board commit covers docs/work only.",
    inputSchema: {
      type: "object",
      properties: { slug: str("Lowercase hyphenated slug."), rank: { type: "integer", minimum: 1 }, title: str("Plan title."), ...PLAN_SECTIONS },
      required: ["slug", "rank"],
    } satisfies Schema<Input<"plan_new">>,
  },
  {
    name: "plan_edit",
    description:
      "Change a plan: replace design sections or the rank (pnpm doc edit-plan), move it active or parked (pnpm doc status), and add or remove items from its tasks.md (pnpm doc set --plan).",
    inputSchema: {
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
    } satisfies Schema<Input<"plan_edit">>,
  },
] as const satisfies readonly ToolSpec[];

/** A tool by its short name (`board_set`); the model calls it as `mcp__orb-board__<name>`. */
type ToolShortName = (typeof TOOLS)[number]["name"];

// ── The tools, the pane and the subagent policy.

const PLUGIN = "orb-board";
const PREFIX = `mcp__${PLUGIN}__`;
const PANE = "board";
const CLI = "tooling/src/doc/cli.ts";
const WORK = "docs/work";
const PLAN_ORDER = "docs/plans/README.md";
const POLL_MS = 5000;
// A landing runs git and the docs check over the whole tree.
const CLI_TIMEOUT_MS = 180_000;
// The pane's own rows above the board lines: the pickers, the drift header and the frame.
const PANE_CHROME_ROWS = 10;
const PANE_MIN_ROWS = 4;
const PANE_DEFAULT_ROWS = 30;
const DRIFT_ROWS = 12;
const ID_WIDTH = 4;
const ALL = "*";
const STATES = ["open", "doing", "blocked"] as const;
const VIEWS = ["board", "stats"] as const satisfies readonly BoardPane["view"][];

/** The tools that write the board; every other tool only reads it. */
const WRITES: ReadonlySet<ToolShortName> = new Set<ToolShortName>([
  "board_item",
  "board_edit",
  "board_set",
  "board_land",
  "board_bulk",
  "plan_new",
  "plan_edit",
]);
const LANE_REFUSAL = `${PLUGIN}: lanes do not change the board. Put the item text or the transition in your report; the orchestrator writes it.`;

const EMPTY: BoardPane = { view: "board", stats: [], plan: null, status: null, lane: null, lines: [], drift: [], plans: [], lanes: [], error: null };
const pane = atom({ plugin: "orb-board", key: "pane" } as const, EMPTY, { shape: "pane-2" });

function shortOf(tool: string): ToolShortName | null {
  const short = tool.startsWith(PREFIX) ? tool.slice(PREFIX.length) : "";
  return TOOLS.find((spec) => spec.name === short)?.name ?? null;
}

// The checkout the session works in: the board a `pnpm doc` typed there would read and write.
let repo = "";

async function repoRoot($: EngineInterface): Promise<string> {
  if (repo !== "") {
    return repo;
  }
  const cwd = await $.session.cwd();
  const top = await $.process.run(["git", "rev-parse", "--show-toplevel"], { cwd });
  if (top.exitCode !== 0) {
    throw new Error(`${cwd} is not inside a git checkout: ${top.stderr.trim()}`);
  }
  repo = top.stdout.trim();
  return repo;
}

interface Ran {
  ok: boolean;
  text: string;
}

async function doc($: EngineInterface, argv: readonly string[], stdin?: string): Promise<Ran> {
  const root = await repoRoot($);
  const out = await $.process.run(["node", `${root}/${CLI}`, ...argv], { cwd: root, timeoutMs: CLI_TIMEOUT_MS, ...(stdin === undefined ? {} : { stdin }) });
  const text = [out.stdout, out.stderr]
    .map((part) => part.trimEnd())
    .filter((part) => part !== "")
    .join("\n");
  return { ok: out.exitCode === 0, text: text === "" ? `pnpm doc ${argv[0] ?? ""} exited ${out.exitCode} and printed nothing` : text };
}

type Answer = { result: string } | { deny: string };
const answer = (ran: Ran): Answer => (ran.ok ? { result: ran.text } : { deny: ran.text });

/** Run each step in order and stop at the first refusal; the answer carries every step's output. */
async function steps($: EngineInterface, argvs: readonly (readonly string[])[]): Promise<Answer> {
  const texts: string[] = [];
  for (const argv of argvs) {
    const ran = await doc($, argv);
    texts.push(ran.text);
    if (!ran.ok) {
      return { deny: texts.join("\n\n") };
    }
  }
  return { result: texts.join("\n\n") };
}

/** One item as `search --json` prints it: the doc tool's parsed WorkItem. */
interface Matched {
  id: number;
  title: string;
  state: string;
  lane: string | null;
  blocked: string | null;
  priority: string | null;
  area: string | null;
  plan: string | null;
  challenge: string | null;
  override: string | null;
}

async function matches($: EngineInterface, filter: BoardFilter): Promise<{ items: Matched[] } | { deny: string }> {
  const ran = await doc($, searchArgv(filter, true));
  return ran.ok ? { items: JSON.parse(ran.text) as Matched[] } : { deny: ran.text };
}

const FIELD_KEYS = ["status", "lane", "blocked", "priority", "area", "plan", "challenge", "override"] as const satisfies readonly (keyof BoardFields)[];
const padId = (id: number): string => String(id).padStart(ID_WIDTH, "0");
const sameIds = (left: readonly number[], right: readonly number[]): boolean =>
  [...left].sort((a, b) => a - b).join() === [...right].sort((a, b) => a - b).join();

function dryRun(items: readonly Matched[], set: BoardFields, argv: readonly string[]): string {
  const changes = items.map((item) => {
    const fields = FIELD_KEYS.flatMap((key) => {
      const next = set[key];
      if (next === undefined) {
        return [];
      }
      const now = key === "status" ? item.state : item[key];
      return [`${key} ${now ?? "none"} -> ${next ?? "none"}`];
    });
    return `  ${padId(item.id)} ${item.title}: ${fields.join(", ")}`;
  });
  const ids = items.map((item) => item.id);
  return [
    `board_bulk dry run: ${ids.length} item(s) match.`,
    ...changes,
    `Would run: pnpm doc ${argv.join(" ")}`,
    `Apply with apply: true and ids: [${ids.join(", ")}].`,
  ].join("\n");
}

/** `board_bulk`: a dry run names the matched ids, each field's change and the exact command; an apply needs those ids back. */
async function bulk($: EngineInterface, e: Input<"board_bulk">): Promise<Answer> {
  const found = await matches($, e.filter);
  if ("deny" in found) {
    return found;
  }
  const ids = found.items.map((item) => item.id);
  if (ids.length === 0) {
    return { result: "board_bulk: no item matches the filter; nothing would change." };
  }
  const argv = setArgv(ids, e.set, e.commit);
  if (e.apply !== true) {
    return { result: dryRun(found.items, e.set, argv) };
  }
  if (!sameIds(ids, e.ids ?? [])) {
    return {
      deny: `board_bulk: the filter now matches [${ids.join(", ")}], not the ids given [${(e.ids ?? []).join(", ")}]. Run the dry run again and pass its ids.`,
    };
  }
  return answer(await doc($, argv));
}

function planEdit($: EngineInterface, e: Input<"plan_edit">): Promise<Answer> {
  const sections = planEditArgv(e);
  const plan: string[][] = [];
  // `edit-plan <slug>` with nothing after it is a refusal; leave it out when only the lifecycle or the tasks move.
  if (sections.length > planEditArgv({ slug: e.slug }).length) {
    plan.push(sections);
  }
  if (e.status !== undefined) {
    plan.push(planStatusArgv(e.slug, e.status, e.blocked));
  }
  if ((e.addTasks ?? []).length > 0) {
    plan.push(setArgv(e.addTasks ?? [], { plan: e.slug }));
  }
  if ((e.removeTasks ?? []).length > 0) {
    plan.push(setArgv(e.removeTasks ?? [], { plan: null }));
  }
  if (plan.length === 0) {
    return Promise.resolve({ deny: `plan_edit: name a section, rank, status or task change for ${planDesign(e.slug)}.` });
  }
  return steps($, plan);
}

function boardEdit($: EngineInterface, e: Input<"board_edit">): Promise<Answer> {
  const text = { what: e.what, why: e.why, done: e.done, evidence: e.evidence };
  const hasText = Object.values(text).some((value) => value !== undefined);
  const hasIdentity = e.title !== undefined || e.kind !== undefined;
  // The commit goes on the last step: a board commit takes every uncommitted change under docs/work with it.
  const plan = [
    ...(hasIdentity ? [identityArgv(e.id, { title: e.title, kind: e.kind }, e.commit === true && !hasText)] : []),
    ...(hasText ? [editArgv(e.id, text, e.commit)] : []),
  ];
  if (plan.length === 0) {
    return Promise.resolve({ deny: "board_edit: name a section (what, why, done, evidence) or a field (title, kind) to change." });
  }
  return steps($, plan);
}

/** `overview` takes the filter flags but not search's words. */
const overviewArgv = (filter: BoardFilter, by?: string): string[] => [
  "overview",
  ...(by === undefined ? [] : ["--by", by]),
  ...searchArgv({ ...filter, text: undefined }, false).slice(1),
];

async function view($: EngineInterface, e: Input<"board_view">): Promise<Answer> {
  const { view: name, by, summary, ...filter } = e;
  switch (name) {
    case "overview":
      return answer(await doc($, overviewArgv(filter, by)));
    case "drift":
      return answer(await doc($, ["drift", ...switchFlag("summary", summary)]));
    case "path":
      return filter.ids === undefined ? { deny: "board_view path: name the item ids." } : answer(await doc($, pathArgv(filter.ids)));
    case "lane":
      return answer(await doc($, filter.lane === undefined ? overviewArgv({ status: ["doing"] }, "lane") : searchArgv(filter, false)));
    case "order":
      return { result: String(await $.fs.read(`${await repoRoot($)}/${PLAN_ORDER}`)) };
    default:
      return assertNever(name);
  }
}

function assertNever(value: never): never {
  throw new Error(`unhandled case ${String(value)}`);
}

/** Serve one call of one of this plugin's tools. The engine checks the input against the tool's schema first. */
async function serve($: EngineInterface, short: ToolShortName, e: McpToolInputs[`${typeof PREFIX}${ToolShortName}`]): Promise<Answer> {
  switch (short) {
    case "board_item": {
      const input = e as Input<"board_item">;
      return answer(await doc($, itemArgv(input), JSON.stringify(input.items)));
    }
    case "board_edit":
      return boardEdit($, e as Input<"board_edit">);
    case "board_set": {
      const { ids, commit, scores, ...fields } = e as Input<"board_set">;
      return answer(await doc($, setArgv(ids, fields, commit, scores)));
    }
    case "board_land":
      return answer(await doc($, landArgv(e as Input<"board_land">)));
    case "board_show":
      return answer(await doc($, showArgv(e as Input<"board_show">)));
    case "board_search":
      return answer(await doc($, searchArgv(e as Input<"board_search">, false)));
    case "board_view":
      return view($, e as Input<"board_view">);
    case "board_stats":
      return answer(await doc($, statsArgv(e as Input<"board_stats">)));
    case "board_next":
      return answer(await doc($, nextArgv(e as Input<"board_next">)));
    case "board_bulk":
      return bulk($, e as Input<"board_bulk">);
    case "plan_new":
      return answer(await doc($, planNewArgv(e as Input<"plan_new">)));
    case "plan_edit":
      return planEdit($, e as Input<"plan_edit">);
    default:
      return assertNever(short);
  }
}

const distinct = (values: readonly (string | null)[]): string[] => [...new Set(values.flatMap((value) => (value === null ? [] : [value])))].sort();

/** The pane's data for its current filter: the CLI's overview and drift lines, and the plans and lanes to pick from. */
async function refresh($: EngineInterface): Promise<void> {
  const cur = await read($, pane);
  const filter: BoardFilter = {
    ...(cur.plan === null ? {} : { plan: cur.plan }),
    ...(cur.lane === null ? {} : { lane: cur.lane }),
    ...(cur.status === null ? {} : { status: [cur.status] }),
  };
  const [lines, drift, all, stats] = await Promise.all([
    doc($, overviewArgv(filter)),
    doc($, ["drift"]),
    matches($, {}),
    cur.view === "stats" ? doc($, statsArgv({})) : Promise.resolve<Ran>({ ok: true, text: "" }),
  ]);
  const items = "items" in all ? all.items : [];
  const error = [lines, drift, stats].find((ran) => !ran.ok)?.text ?? ("deny" in all ? all.deny : null);
  await update($, pane, (v) => ({
    ...v,
    stats: stats.ok ? stats.text.split("\n").filter((line) => line !== "") : [],
    lines: lines.ok ? lines.text.split("\n") : [],
    drift: drift.ok ? drift.text.split("\n").filter((line) => line !== "") : [],
    plans: distinct(items.map((item) => item.plan)),
    lanes: distinct(items.map((item) => item.lane)),
    error,
  }));
}

// The board's files by name and time, so a poll refreshes the pane only when docs/work changed.
let seen = "";

async function workSignature($: EngineInterface): Promise<string> {
  const entries = await $.fs.list(`${await repoRoot($)}/${WORK}`);
  return entries
    .map((entry) => `${entry.name}:${entry.mtimeMs}`)
    .sort()
    .join("|");
}

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    const help = await doc($, ["help"]).catch((err: Error): Ran => ({ ok: false, text: err.message }));
    const usage = help.ok
      ? `\n\nThe doc CLI's usage (pnpm doc help); the tool maps its fields onto these flags:\n${help.text}`
      : `\n\n(pnpm doc help failed: ${help.text})`;
    for (const spec of TOOLS) {
      await $.tool.register({ name: spec.name, description: `${spec.description}${WRITES.has(spec.name) ? usage : ""}`, inputSchema: spec.inputSchema });
    }
    await $.command.register({ name: PANE, description: "Open the live work board: overview and drift, filterable by plan, status and lane" });
    void $.clock.every(POLL_MS, async () => {
      const signature = await workSignature($).catch(() => seen);
      if (signature !== seen) {
        seen = signature;
        await refresh($);
      }
    });
    return next(e);
  });

  on("command.run", { command: PANE }, async ($) => {
    await $.ui.open({ id: PANE, title: "Board" });
    seen = await workSignature($).catch(() => "");
    await refresh($);
    return { text: "Board pane opened." };
  });

  on("tool.offer", (_$, e, next) => {
    const short = shortOf(e.tool);
    return short !== null && WRITES.has(short) && e.agentId !== undefined ? { isOffered: false } : next(e);
  });

  on("tool.call", async ($, e, next) => {
    const short = shortOf(e.tool);
    if (short === null) {
      return next(e);
    }
    if (WRITES.has(short) && e.agentId !== undefined) {
      return { deny: LANE_REFUSAL };
    }
    try {
      return await serve($, short, e as McpToolInputs[`${typeof PREFIX}${ToolShortName}`]);
    } catch (err) {
      return { deny: `${PLUGIN}: ${(err as Error).message}` };
    }
  });

  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const { Box, Text, Select } = $.ui.resolve(e);
    const v = await read($, pane);
    const pick =
      (key: "plan" | "status" | "lane") =>
      (value: string): void => {
        void update($, pane, (cur) => ({ ...cur, [key]: value === ALL ? null : value })).then(() => refresh($));
      };
    const options = (values: readonly string[]): { value: string; label: string }[] => [
      { value: ALL, label: "all" },
      ...values.map((value) => ({ value, label: value })),
    ];
    const pickView = (value: string): void => {
      void update($, pane, (cur) => ({ ...cur, view: VIEWS.find((name) => name === value) ?? cur.view })).then(() => refresh($));
    };
    const rows = Math.max(PANE_MIN_ROWS, (e.viewport?.rows ?? PANE_DEFAULT_ROWS) - PANE_CHROME_ROWS);
    return (
      <Box flexDirection="column">
        <Box flexDirection="row">
          <Select key="view" label="view " value={v.view} options={VIEWS.map((value) => ({ value, label: value }))} onSelect={pickView} />
          <Text> </Text>
          <Select key="plan" label="plan " value={v.plan ?? ALL} options={options(v.plans)} onSelect={pick("plan")} />
          <Text> </Text>
          <Select key="status" label="status " value={v.status ?? ALL} options={options(STATES)} onSelect={pick("status")} />
          <Text> </Text>
          <Select key="lane" label="lane " value={v.lane ?? ALL} options={options(v.lanes)} onSelect={pick("lane")} />
        </Box>
        {v.error !== null && <Text color="red">{v.error}</Text>}
        {v.view === "stats" &&
          v.stats.slice(0, rows + DRIFT_ROWS).map((line) => (
            <Text key={`s:${line}`} dimColor={!line.startsWith("  ")}>
              {line}
            </Text>
          ))}
        {v.view === "board" &&
          v.lines.slice(0, rows).map((line) => (
            <Text key={`l:${line}`} dimColor={!line.startsWith("  ")}>
              {line}
            </Text>
          ))}
        {v.view === "board" && <Text bold={true}>drift ({v.drift.length})</Text>}
        {v.view === "board" && v.drift.length === 0 && <Text dimColor={true}>Nothing needs action.</Text>}
        {v.view === "board" &&
          v.drift.slice(0, DRIFT_ROWS).map((line) => (
            <Text key={`d:${line}`} color="yellow">
              {line}
            </Text>
          ))}
      </Box>
    );
  });
};
