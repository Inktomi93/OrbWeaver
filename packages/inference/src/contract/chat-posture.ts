// What a chat turn's reasoning and output cap resolve from beyond the intent and the model: the posture the request
// carries into the one reasoning resolver (`plan/request.ts`) and the route facts the output sizing reads.

import type { ResolvedRouteFeatures, Task } from "@orb/contracts/inference";

// How a chat request's reasoning resolves. `chat` is a delivered turn. `side-gen` is a summarize or structured
// item: reasoning is off unless the role preset states an effort or a budget, and the output cap grows by the
// room reasoning that runs may take.
const CHAT_POSTURES = ["chat", "side-gen"] as const;
export type ChatPosture = (typeof CHAT_POSTURES)[number];

/** The posture of a summarize or structured item, and of a diagnostic ping that must not spend reasoning. */
export const SIDE_GEN_POSTURE = "side-gen" satisfies ChatPosture;

/** What a posture changes about a turn. A posture added to the union fails this table until it states every fact. */
export interface PostureFacts {
  /** The output cap grows by the room reasoning that runs may take. */
  readonly growsOutputCap: boolean;
  /** Nothing waits on the item, so a wedged turn takes the idle ceiling the HTTP wires use. */
  readonly idleBounded: boolean;
  /** A turn that states no reasoning runs it off, through the mandatory clamp, instead of at the model's default. */
  readonly reasoningOffUnstated: boolean;
}

const POSTURE_FACTS = {
  chat: { growsOutputCap: false, idleBounded: false, reasoningOffUnstated: false },
  "side-gen": { growsOutputCap: true, idleBounded: true, reasoningOffUnstated: true },
} as const satisfies Record<ChatPosture, PostureFacts>;

/** The posture a request runs under: the one it states, else a delivered chat turn. The entry that reads a request calls
 *  this once, and everything below it takes a stated posture. */
export function postureOfRequest(posture: ChatPosture | undefined): ChatPosture {
  return posture ?? "chat";
}

/** The facts of the posture a request states; a request that states none is a delivered chat turn. */
export function postureFactsOf(posture: ChatPosture | undefined): PostureFacts {
  return POSTURE_FACTS[postureOfRequest(posture)];
}

// The posture each task's chat turn runs under; the side-generation tasks are the items of `roles/side-gen.ts`.
const TASK_POSTURE = {
  chat: "chat",
  summarize: "side-gen",
  structured: "side-gen",
  generateImage: "chat",
  embed: "chat",
  imageEmbed: "chat",
  rerank: "chat",
  buddy: "chat",
} as const satisfies Record<Task, ChatPosture>;

/** The posture a task's chat turn runs under, so a readout of a role resolves as that role's turn does. */
export function postureOfTask(task: Task): ChatPosture {
  return TASK_POSTURE[task];
}

/** The route facts the output sizing reads. The reasoning channel is optional: a caller that names none sizes for a route
 *  whose wire spells every effort level. */
export interface OutputRoute {
  readonly features: Pick<ResolvedRouteFeatures, "thinkingBudgetAddsToCap" | "outputCapRequired" | "verbosityField"> &
    Partial<Pick<ResolvedRouteFeatures, "reasoningChannel">>;
}

/** What a turn's resolution depends on beyond the intent and the model. */
export interface ResolveChatOptions {
  /** {@link ChatPosture}; absent reads as {@link postureOfRequest}'s default, a delivered chat turn. */
  readonly posture?: ChatPosture | undefined;
  /** The route the turn rides, whose features say how a reasoning budget and the output cap combine. Required: a caller
   *  that left it out would size the cap as if neither held, which is a wrong cap on a route where one does. */
  readonly route: OutputRoute;
}
