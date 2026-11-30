// The Den's writes (D362, D364), each a module-scope `createEntityMutation`. The buddy has no bus room, so every write
// reconciles the reads it moves; a running build's own freshness rides its workload room (`use-buddy-build-stream.ts`).

import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { SectionPatchVars, Trpc } from "#data";
import { createEntityMutation } from "#data";
import { connectionBindingRefusalOf, trpcErrorMessage } from "#lib";
import {
  BUDDY_SETTINGS_SAVE_FAILED,
  DEN_APPLY_FAILED,
  DEN_CHAT_FAILED,
  DEN_COMPACT_FAILED,
  DEN_DISCARD_FAILED,
  DEN_FEED_FAILED,
  DEN_HATCH_FAILED,
  DEN_NEW_SESSION_FAILED,
  DEN_SEND_FAILED,
  HATCH_MODEL_SUBJECT,
  WORKSHOP_LIMIT_FAILED,
  WORKSHOP_STOP_FAILED,
} from "../lib/buddy-copy.ts";

// The buddy's refusals (the instance switch is off, the session is busy, a cap is out of range) are the server's own
// sentences, so a toast forwards them and falls back only when the error is not one of ours.
function serverReason(fallback: string): (error: unknown) => string {
  return (error) => trpcErrorMessage(error) ?? fallback;
}

/** Hatch the caller's buddy: from here on the Den, its settings and its notices show. */
export const useHatchBuddy = createEntityMutation<inferInput<Trpc["buddy"]["hatch"]>, inferOutput<Trpc["buddy"]["hatch"]>>({
  options: (trpc) => trpc.buddy.hatch.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter()],
  // A refused pick is the hatch form's own line, so it raises no toast.
  errorToast: (error) => (connectionBindingRefusalOf(error, HATCH_MODEL_SUBJECT) === null ? serverReason(DEN_HATCH_FAILED)(error) : null),
});

/** Stamp the user's visit and read what happened while they were away. Opening the Den does it, not the user. */
export const useUpdateBuddySettings = createEntityMutation<SectionPatchVars<"buddy">, unknown>({
  options: (trpc) => trpc.settings.updateUserSettingsSection.mutationOptions(),
  busDriven: true, // updateUserSettingsSection emits settingsChanged; USER_BUS covers getUserSettings.
  errorToast: BUDDY_SETTINGS_SAVE_FAILED,
});

export const useGreetBuddy = createEntityMutation<inferInput<Trpc["buddy"]["greet"]>, inferOutput<Trpc["buddy"]["greet"]>>({
  options: (trpc) => trpc.buddy.greet.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.companion.queryFilter()],
  backgroundFailure: "buddyGreet",
});

/** Give the buddy a treat: a host event of its own, which moves its mood, a stat and its bond. */
export const useFeedBuddy = createEntityMutation<inferInput<Trpc["buddy"]["feed"]>, inferOutput<Trpc["buddy"]["feed"]>>({
  options: (trpc) => trpc.buddy.feed.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.companion.queryFilter()],
  errorToast: serverReason(DEN_FEED_FAILED),
});

export const useStartBuddySession = createEntityMutation<inferInput<Trpc["buddy"]["startSession"]>, inferOutput<Trpc["buddy"]["startSession"]>>({
  options: (trpc) => trpc.buddy.startSession.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.listSessions.queryFilter()],
  errorToast: serverReason(DEN_NEW_SESSION_FAILED),
});

/** Send a message, or continue a stopped build with `text: null`: both start a build workload. */
export const useSendToBuddy = createEntityMutation<inferInput<Trpc["buddy"]["send"]>, inferOutput<Trpc["buddy"]["send"]>>({
  options: (trpc) => trpc.buddy.send.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter(), trpc.workloads.list.pathFilter()],
  errorToast: serverReason(DEN_SEND_FAILED),
});

/** Send one message to the buddy's chat area: the turn runs inside the request, so its reply and any draft it made are read back. */
export const useChatWithBuddy = createEntityMutation<inferInput<Trpc["buddy"]["chat"]>, inferOutput<Trpc["buddy"]["chat"]>>({
  options: (trpc) => trpc.buddy.chat.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter()],
  errorToast: serverReason(DEN_CHAT_FAILED),
});

/** Apply chat-area drafts: each goes through its kind's own door, so the settings, rules and connections it moved are read again. */
export const useApplyBuddyDrafts = createEntityMutation<inferInput<Trpc["buddy"]["applyDrafts"]>, inferOutput<Trpc["buddy"]["applyDrafts"]>>({
  options: (trpc) => trpc.buddy.applyDrafts.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter(), trpc.settings.pathFilter(), trpc.automation.pathFilter(), trpc.connection.pathFilter()],
  errorToast: serverReason(DEN_APPLY_FAILED),
});

/** Turn chat-area drafts down: they are deleted and nothing they proposed applies. */
export const useDiscardBuddyDrafts = createEntityMutation<inferInput<Trpc["buddy"]["discardDrafts"]>, inferOutput<Trpc["buddy"]["discardDrafts"]>>({
  options: (trpc) => trpc.buddy.discardDrafts.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.reviewDrafts.queryFilter()],
  errorToast: serverReason(DEN_DISCARD_FAILED),
});

export const useCompactBuddySession = createEntityMutation<inferInput<Trpc["buddy"]["compact"]>, inferOutput<Trpc["buddy"]["compact"]>>({
  options: (trpc) => trpc.buddy.compact.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter()],
  errorToast: serverReason(DEN_COMPACT_FAILED),
});

/** Set or clear a workspace's limit. A build waiting at the old limit resumes, so its workload row moves too. */
export const useSetBuddyLimit = createEntityMutation<inferInput<Trpc["buddy"]["setLimit"]>, inferOutput<Trpc["buddy"]["setLimit"]>>({
  options: (trpc) => trpc.buddy.setLimit.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter(), trpc.workloads.list.pathFilter()],
  errorToast: serverReason(WORKSHOP_LIMIT_FAILED),
});

/** Stop the running build through the workload door, which owns cancel for every kind. */
export const useStopBuddyBuild = createEntityMutation<inferInput<Trpc["workloads"]["cancel"]>, inferOutput<Trpc["workloads"]["cancel"]>>({
  options: (trpc) => trpc.workloads.cancel.mutationOptions(),
  invalidates: (trpc) => [trpc.workloads.list.pathFilter()],
  errorToast: serverReason(WORKSHOP_STOP_FAILED),
});
