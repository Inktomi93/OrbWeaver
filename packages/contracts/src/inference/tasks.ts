// The TASK axis — what a caller asks the runtime for, NAMED AT THE CALL SITE (never guessed from an
// option). Routable tasks are the Connections pane's Model-roles slots and the only legal
// `connection_bindings.task` values; a non-routable task RIDES another task's binding (`ridesOn`).
//
// The tuple's ORDER IS ARBITRARY. The client owns its render order — a contract tuple is not a UI decision.
//
// `scope: "owner"` marks the vector-space tasks: an owner has ONE embedding space, so the actor fold
// ignores a rule's or a plugin's ref for them. `spend: "background"` marks the tasks that run unattended,
// which a connection funds only when its `allowBackground` flag is on.

import { z } from "zod";
import type { ModelKind } from "./kinds.ts";
import type { Modality } from "./modalities.ts";
import type { StructuredShape } from "./structured-shape.ts";

export const TASKS = ["chat", "summarize", "structured", "generateImage", "embed", "imageEmbed", "rerank", "buddy"] as const;
export type Task = (typeof TASKS)[number];
export const taskSchema = z.enum(TASKS) satisfies z.ZodType<Task>;

/** Tasks no wire serves. An authored row or a new upload naming one is refused; a stored provider row
 *  or an installed manifest may still name one, and its read-back parse drops it. */
export const RETIRED_TASKS = ["agent"] as const;

/** What a task DEMANDS of the connection it resolves to, spelled in capability vocabulary. Checked by
 *  `requirementMet` at resolve (a `{ ok: false, missing }` result, never a throw) and by the picker. */
export interface CapabilityRequirement {
  readonly input?: readonly Modality[] | undefined;
  readonly output?: readonly Modality[] | undefined;
  readonly tools?: boolean | undefined;
  /** The structured carriers that would satisfy this task, strongest of them first: the route must state at least one.
   *  A task that needs a JSON schema says `["schema"]`. A looser one may list `["json-object", "tool-forced"]` and take
   *  whichever of them the route states. Absent ⇒ no structured need. */
  readonly structured?: readonly StructuredShape[] | undefined;
}

interface TaskDefFields {
  readonly kind: ModelKind;
  readonly requires?: CapabilityRequirement | undefined;
  readonly scope: "actor" | "owner";
  readonly spend: "foreground" | "background";
  /** Whether a turn of this task is addressed by a chat api. Every other task resolves on its route with no api: an
   *  embedding, a rerank, an image. */
  readonly chatApi: boolean;
}

export type TaskDef = TaskDefFields & ({ readonly routable: true; readonly ridesOn?: never } | { readonly routable: false; readonly ridesOn: RoutableTask });

/** The built-in encoder's vector width (the seed `embed` row below). An owner's space is as wide as whatever
 *  embedder they bind; this is only the width a default install's space has. */
export const BUILT_IN_EMBED_DIMS = 1024;

/** The model ids of the curated `local-light` rows, spelled once: the seed and the curated rows read these, never a
 *  position in the seed list. */
export const LOCAL_LIGHT_MODELS = {
  encoder: "jinaai/jina-clip-v2",
  reranker: "cross-encoder/ettin-reranker-32m-v1",
  lightReranker: "cross-encoder/ettin-reranker-17m-v1",
  earlierReranker: "Xenova/ms-marco-MiniLM-L-6-v2",
} as const;

/** The two rows every user is SEEDED with, a convenience and never a special row: the local-light encoder and
 *  reranker, both ordinary `user_connections` on the `local-light`
 *  provider with a `user` binding for `embed` / `rerank`. The ids are the curated `local-light` rows'. The label
 *  is what Model roles shows, so it says what the row does; the seed keys on the slot, never the label.
 *  `earlierModels` are models a previous release seeded into the same slot: the seed moves a slot row the user
 *  never edited off them onto `model`. Each stays in the built-in catalog, so a user can still pick it.
 *  `earlierLabels` are labels a previous release seeded the row under: with `label`, the only labels that mark an
 *  unslotted row as the seed's own, so a row the user made is never adopted. */
export const LOCAL_LIGHT_SEED_ROWS = [
  { task: "embed", model: LOCAL_LIGHT_MODELS.encoder, label: "Built-in embeddings", earlierModels: [], earlierLabels: ["local-light · encoder"] },
  {
    task: "rerank",
    model: LOCAL_LIGHT_MODELS.reranker,
    label: "Built-in reranker",
    earlierModels: [LOCAL_LIGHT_MODELS.earlierReranker],
    earlierLabels: ["local-light · reranker"],
  },
] as const;

/** The seed slot a seeded row fills (`user_connections.seed_slot`): its task. The seed's idempotency key, so a
 *  relabel or a model change never adds a row beside the one the user already has. */
export type LocalLightSeedSlot = (typeof LOCAL_LIGHT_SEED_ROWS)[number]["task"];

// `as const satisfies` (not a `Record<Task, TaskDef>` annotation): the literal `routable` flags must
// survive so `RoutableTask` can be DERIVED from the rows rather than spelled twice.
// The text tasks require text output. A model whose output nothing states keeps the floor's text, so only a stated
// non-text output (an image model) leaves them.
const TEXT_OUT = { output: ["text"] } as const;
const taskDefinitions = {
  chat: { kind: "generation", requires: TEXT_OUT, scope: "actor", spend: "foreground", chatApi: true, routable: true },
  summarize: { kind: "generation", requires: TEXT_OUT, scope: "actor", spend: "background", chatApi: true, routable: true },
  // The one-shot schema-constrained call: its own task on the wire, riding the summarize binding.
  structured: {
    kind: "generation",
    requires: { ...TEXT_OUT, structured: ["schema"] },
    scope: "actor",
    spend: "background",
    chatApi: true,
    routable: false,
    ridesOn: "summarize",
  },
  generateImage: { kind: "generation", requires: { output: ["image"] }, scope: "actor", spend: "foreground", chatApi: false, routable: true },
  embed: { kind: "embedding", scope: "owner", spend: "background", chatApi: false, routable: true },
  imageEmbed: { kind: "embedding", requires: { input: ["image"] }, scope: "owner", spend: "background", chatApi: false, routable: true },
  rerank: { kind: "rerank", scope: "owner", spend: "background", chatApi: false, routable: true },
  // The buddy's build loop (D364): every step is a tool call, and a build keeps running after the tab closes.
  buddy: { kind: "generation", requires: { ...TEXT_OUT, tools: true }, scope: "actor", spend: "background", chatApi: true, routable: true },
} as const;

export const TASK_DEFS = taskDefinitions satisfies Record<Task, TaskDef>;

/** The row as its TYPE (the `as const` literal union has no `requires` on the rows that state none). */
export function taskDef(task: Task): TaskDef {
  return TASK_DEFS[task];
}

/** The tasks a `connection_bindings` row may name — derived from `TASK_DEFS`, never a second list. */
export type RoutableTask = { [T in Task]: (typeof taskDefinitions)[T]["routable"] extends true ? T : never }[Task];
// `z.enum` and the drizzle `enum` column both need a tuple the compiler knows is non-empty; a `filter` result is not.
function nonEmpty<T>(values: readonly T[]): readonly [T, ...T[]] {
  const [first, ...rest] = values;
  if (first === undefined) {
    throw new Error("expected at least one value");
  }
  return [first, ...rest];
}

export const ROUTABLE_TASKS = nonEmpty(TASKS.filter((task): task is RoutableTask => TASK_DEFS[task].routable));

const ROUTABLE_TASK_SET: ReadonlySet<string> = new Set<string>(ROUTABLE_TASKS);

export const routableTaskSchema = z.enum(ROUTABLE_TASKS) satisfies z.ZodType<RoutableTask>;

/** The buddy's role (D364). Only a user who hatched a buddy holds or sees its binding (D362). */
export const BUDDY_TASK = "buddy" satisfies RoutableTask;

export function isRoutableTask(task: Task): task is RoutableTask {
  return ROUTABLE_TASK_SET.has(task);
}

/** The binding a task resolves through: itself when routable, else the task it rides. Total by
 *  construction — every non-routable row names its `ridesOn` (`tests/server/ports/correlated-variants.test-d.ts`). */
export function bindingTaskOf(task: Task): RoutableTask {
  if (isRoutableTask(task)) {
    return task;
  }
  return TASK_DEFS[task].ridesOn;
}

/** Every task of one kind — what a connection on a model of that kind can serve at most. */
export function tasksOfKind(kind: ModelKind): readonly Task[] {
  return TASKS.filter((task) => TASK_DEFS[task].kind === kind);
}
