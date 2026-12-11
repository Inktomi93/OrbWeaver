// The probe plan's shapes: a character card, a room, and the steps one case runs. The data is lib/fixture.ts.
import type { ChatInjectionInput, GroupConfigInput, OpeningPolicy } from "@orb/contracts/chat";
import type { CacheCase } from "./types.ts";

/** One probe character. `key` names it inside a run; the stored handle adds the run tag. */
export interface CardSpec {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly greeting: string;
  readonly systemPrompt: string;
}

export const ROOM_KINDS = ["solo", "per-speaker", "narrator"] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

export interface RoomSpec {
  readonly cards: readonly CardSpec[];
  /** `generate` is not a creation-time opening; it is a turn run after the chat exists. */
  readonly opening: Exclude<OpeningPolicy, "generate">;
  /** Null for a one-character chat. */
  readonly group: GroupConfigInput | null;
  /** The steps that put the shared prefix into the room's history, run once before its cases. A call they
   *  measure opens the judged sequence of the room's first case. */
  readonly prefixSteps: readonly ProbeStep[];
}

/** Which of a step's provider calls join the case's judged sequence. */
export const MEASURES = ["none", "last", "all"] as const;
export type Measure = (typeof MEASURES)[number];

/** The voice an in-chat note speaks in. */
export type NoteRole = ChatInjectionInput["role"];

/** One step: a send (with the reply count a group round must produce), a continue, a swipe of the last reply (with
 *  steer text when `guidance` is set), an in-chat note, the removal of every note the room set, a user row committed
 *  without a reply, a generate that answers the history as it stands, an edit of the user row `userRowsBack` rows
 *  above the newest, or the deletion of the last user row and every reply after it. */
export type ProbeStep =
  | { readonly kind: "send"; readonly content: string; readonly measure: Measure; readonly speakers?: number }
  | { readonly kind: "continue"; readonly measure: Measure }
  | { readonly kind: "swipe"; readonly measure: Measure; readonly guidance?: string }
  | { readonly kind: "note"; readonly depth: number; readonly role: NoteRole; readonly content: string }
  | { readonly kind: "clear-notes" }
  | { readonly kind: "commit"; readonly content: string }
  | { readonly kind: "generate"; readonly measure: Extract<Measure, "none" | "last"> }
  | { readonly kind: "edit"; readonly userRowsBack: number; readonly content: string }
  | { readonly kind: "delete-last-exchange" };

/** The steps that drive a turn and so produce replies. */
export type TurnStep = Extract<ProbeStep, { kind: "send" | "continue" | "swipe" | "generate" }>;

export function isTurnStep(step: ProbeStep): step is TurnStep {
  return step.kind === "send" || step.kind === "continue" || step.kind === "swipe" || step.kind === "generate";
}

/** The steps that change the chat without a provider call. */
export type EditStep = Exclude<ProbeStep, TurnStep>;

/** The replies a turn step is planned to produce; a generate answers with at least this many. */
export function plannedReplies(step: TurnStep): number {
  return step.kind === "send" ? (step.speakers ?? 1) : 1;
}

/** How many of a turn's `replies` a measure puts in the judged sequence. */
export function judgedReplies(measure: Measure, replies: number): number {
  if (measure === "none") {
    return 0;
  }
  return measure === "last" ? Math.min(1, replies) : replies;
}

export interface CasePlan {
  readonly room: RoomKind;
  readonly steps: readonly ProbeStep[];
}

/** The cases one room runs, in order, in one shared chat. */
export interface RoomRun {
  readonly room: RoomKind;
  readonly cases: readonly CacheCase[];
}
