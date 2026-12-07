// What a chat turn's reasoning and output cap resolve from beyond the intent and the model: the posture the request
// carries into the one reasoning resolver (`plan/request.ts`) and the route facts the output sizing reads.

import type { ResolvedRouteFeatures, Task } from "@orb/contracts/inference";

/** How a chat request's reasoning resolves. `chat` is a delivered turn. `side-gen` is a summarize or structured
 *  item: reasoning is off unless the role preset states an effort or a budget, and the output cap grows by the
 *  room reasoning that runs may take. */
const CHAT_POSTURES = ["chat", "side-gen"] as const;
export type ChatPosture = (typeof CHAT_POSTURES)[number];

/** The tasks whose items run as side-generation chat turns (`roles/side-gen.ts`). */
const SIDE_GEN_TASKS: ReadonlySet<Task> = new Set<Task>(["summarize", "structured"]);

/** The posture a task's chat turn runs under, so a readout of a role resolves as that role's turn does. */
export function postureOfTask(task: Task): ChatPosture {
  return SIDE_GEN_TASKS.has(task) ? "side-gen" : "chat";
}

/** The route facts the output sizing reads. The reasoning channel is optional: a caller that names none sizes for a route
 *  whose wire spells every effort level. */
export interface OutputRoute {
  readonly features: Pick<ResolvedRouteFeatures, "thinkingBudgetAddsToCap" | "outputCapRequired"> & Partial<Pick<ResolvedRouteFeatures, "reasoningChannel">>;
}

/** What a turn's resolution depends on beyond the intent and the model. */
export interface ResolveChatOptions {
  /** {@link ChatPosture}; absent is a delivered chat turn. */
  readonly posture?: ChatPosture | undefined;
  /** The route the turn rides, whose features say how a reasoning budget and the output cap combine. Required: a caller
   *  that left it out would size the cap as if neither held, which is a wrong cap on a route where one does. */
  readonly route: OutputRoute;
}
