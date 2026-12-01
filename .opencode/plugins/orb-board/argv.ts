// Tool input to `pnpm doc` argv, one builder per verb. The CLI parses, validates and refuses; a builder only spells
// what the input names, so a field the input leaves out never reaches the command line.
import type {
  BoardEditInput,
  BoardFields,
  BoardFilter,
  BoardItemInput,
  BoardLandInput,
  BoardNextInput,
  BoardShowInput,
  BoardStatsInput,
  BoardViewInput,
  DocDueInput,
  DocFormatInput,
  DocNewInput,
  DocRemoveInput,
  DocReviewInput,
  IdSpec,
  PlanEditInput,
  PlanNewInput,
  PlanSections,
} from "./inputs.ts";

const COMMIT = "--commit";
// `set` reads `-` as "clear this field".
const CLEAR = "-";
const PLAN_FLAGS = ["goal", "shape", "rejected", "coupled", "test-plan"] as const satisfies readonly (keyof PlanSections)[];

export const flag = (name: string, value: string | undefined): string[] => (value === undefined ? [] : [`--${name}`, value]);
export const list = (name: string, values: readonly string[] | undefined): string[] =>
  values === undefined || values.length === 0 ? [] : [`--${name}`, values.join(",")];
export const commitFlag = (on: boolean | undefined): string[] => (on === true ? [COMMIT] : []);
export const switchFlag = (name: string, on: boolean | undefined): string[] => (on === true ? [`--${name}`] : []);
/** An id array joins into the CLI's `--ids` list; a string is already its spelling (`4218-4228,4230`). */
export const idSpec = (ids: IdSpec | undefined): string | undefined => (Array.isArray(ids) ? ids.join(",") : ids);

/** The filter flags `overview` and `search` share; `text` is only `search`'s, as its positional words. */
export function filterArgs(filter: BoardFilter): string[] {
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

export function searchArgv(filter: BoardFilter, json: boolean): string[] {
  return ["search", ...(filter.text === undefined ? [] : [filter.text]), ...filterArgs(filter), ...(json ? ["--json"] : [])];
}
/** `set <ids> [state] --field value…`; a null field is cleared. `scores` spells the five axes in one `--scores`. */
export function setArgv(
  ids: readonly number[],
  fields: BoardFields,
  settings: { readonly scores?: readonly number[]; readonly commit?: boolean } = {},
): string[] {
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
    ...(settings.scores === undefined ? [] : ["--scores", settings.scores.join(",")]),
    ...commitFlag(settings.commit),
  ];
}

/** Every mint goes through `item --from -`: the batch rides on standard input, one item or many. `check` judges the
 *  text rules and writes nothing; `noDupCheck` skips the duplicate warning; `json` prints the new ids as an object. */
export function itemArgv(input: Pick<BoardItemInput, "commit" | "check" | "noDupCheck" | "json">): string[] {
  return [
    "item",
    "--from",
    "-",
    ...commitFlag(input.commit),
    ...switchFlag("check", input.check),
    ...switchFlag("no-dup-check", input.noDupCheck),
    ...switchFlag("json", input.json),
  ];
}

/** `show`: an id array is positional, a range string is `--ids`; `brief` and `sections` pick the narrower views. */
export function showArgv(input: Pick<BoardShowInput, "ids" | "brief" | "sections">): string[] {
  const ids = Array.isArray(input.ids) ? input.ids.map(String) : ["--ids", input.ids];
  return ["show", ...ids, ...switchFlag("brief", input.brief), ...list("sections", input.sections)];
}

/** `path`: the ids of items whose files to print. */
export function pathArgv(ids: IdSpec): string[] {
  return ["path", ...(Array.isArray(ids) ? ids.map(String) : ["--ids", ids])];
}

export function nextArgv(input: Pick<BoardNextInput, "plan" | "area" | "limit">): string[] {
  return ["next", ...flag("plan", input.plan), ...flag("area", input.area), ...flag("limit", input.limit === undefined ? undefined : String(input.limit))];
}

export function statsArgv(input: Pick<BoardStatsInput, "days" | "json">): string[] {
  return ["stats", ...flag("days", input.days === undefined ? undefined : String(input.days)), ...switchFlag("json", input.json)];
}

export function editArgv(id: number, sections: Pick<BoardEditInput, "what" | "why" | "done" | "evidence">, on?: boolean): string[] {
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
export function identityArgv(id: number, identity: Pick<BoardEditInput, "title" | "kind">, on?: boolean): string[] {
  return ["set", String(id), ...flag("title", identity.title), ...flag("kind", identity.kind), ...commitFlag(on)];
}

export function landArgv(input: BoardLandInput): string[] {
  const ids = (input.ids ?? []).map(String);
  const json = switchFlag("json", input.json);
  switch (input.mode) {
    case "stage":
      return ["land", ...ids, "--stage", ...json];
    case "evidence":
      return ["land", ...ids, "--evidence", ...(input.evidence === undefined ? [] : [input.evidence]), ...json];
    case "merged":
      return ["land", "--merged", ...(input.headMerge === true ? ["--head-merge"] : []), ...json];
    default:
      return assertNever(input.mode);
  }
}

const planFlags = (sections: PlanSections): string[] => PLAN_FLAGS.flatMap((name) => flag(name, sections[name]));

export function planNewArgv(input: PlanNewInput): string[] {
  return ["new", "plan", input.slug, "--rank", String(input.rank), ...flag("title", input.title), ...planFlags(input)];
}

export function planEditArgv(input: PlanEditInput): string[] {
  return ["edit-plan", input.slug, ...planFlags(input), ...(input.rank === undefined ? [] : ["--rank", String(input.rank)])];
}

/** `status <status> <design.md>`: a plan's lifecycle is a doc status, moved by path. */
export function planStatusArgv(slug: string, status: string, blocked?: string): string[] {
  return ["status", status, planDesign(slug), ...flag("blocked", blocked)];
}

export const planDesign = (slug: string): string => `docs/plans/${slug}/design.md`;

/** `overview` takes the filter flags but not search's words. */
export function overviewArgv(filter: BoardFilter, by?: string): string[] {
  return ["overview", ...(by === undefined ? [] : ["--by", by]), ...searchArgv({ ...filter, text: undefined }, false).slice(1)];
}

/** `view` picks the verb: the filter views, the plan order file, or the file path of each item. */
export function viewArgv(input: BoardViewInput): string[] {
  const { view, by, summary, ...filter } = input;
  switch (view) {
    case "overview":
      return overviewArgv(filter, by);
    case "drift":
      return ["drift", ...switchFlag("summary", summary)];
    case "path":
      return input.ids === undefined ? [] : pathArgv(input.ids);
    case "lane":
      return filter.lane === undefined ? overviewArgv({ status: ["doing"] }, "lane") : searchArgv(filter, false);
    case "order":
      return [];
    default:
      return assertNever(view);
  }
}

/** `help` prints every verb's flags; it takes nothing. */
export const helpArgv = (): string[] => ["help"];

/** `due` lists docs whose cited code changed since their review; the globs narrow the set. */
export const dueArgv = (input: DocDueInput): string[] => ["due", ...(input.globs ?? [])];

/** `review` marks docs reviewed today. */
export const reviewArgv = (input: DocReviewInput): string[] => ["review", ...input.targets];

/** `index` regenerates the generated indexes. */
export const indexArgv = (): string[] => ["index"];

/** `remove` deletes governed docs nothing cites, by item id or by path. */
export const removeArgv = (input: DocRemoveInput): string[] => ["remove", ...input.targets.map(String)];

/** `format` writes or lists compact markdown; `apply` is `--write`, absence is `--check`. */
export const formatArgv = (input: DocFormatInput): string[] => ["format", input.apply === true ? "--write" : "--check", ...(input.files ?? [])];

/** `new adr` takes the body sections; `new law` takes a title only. */
export function docNewArgv(input: DocNewInput): string[] {
  if (input.kind === "law") {
    return ["new", "law", input.slug, ...flag("title", input.title)];
  }
  return [
    "new",
    "adr",
    input.slug,
    ...flag("title", input.title),
    ...flag("context", input.context),
    ...flag("decision", input.decision),
    ...flag("consequences", input.consequences),
    ...flag("alternatives", input.alternatives),
  ];
}

export function assertNever(value: never): never {
  throw new Error(`unhandled case ${String(value)}`);
}
