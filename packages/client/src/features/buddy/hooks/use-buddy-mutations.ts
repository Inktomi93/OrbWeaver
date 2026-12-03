// The Den's writes (D362, D364), each a module-scope `createEntityMutation`. The buddy has no bus room, so every write
// reconciles the reads it moves; a running build's own freshness rides its workload room (`use-buddy-build-stream.ts`).

import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { SectionPatchVars, Trpc } from "#data";
import { createEntityMutation } from "#data";
import { connectionBindingRefusalOf, trpcErrorMessage } from "#lib";
import {
  BUDDY_DELETE_FAILED,
  BUDDY_ON_FAILED,
  BUDDY_SETTINGS_SAVE_FAILED,
  CONTEXT_SIZE_FAILED,
  DEN_APPLY_FAILED,
  DEN_CHAT_FAILED,
  DEN_COMPACT_FAILED,
  DEN_DISCARD_FAILED,
  DEN_FEED_FAILED,
  DEN_HATCH_FAILED,
  DEN_MUTE_FAILED,
  DEN_NEW_SESSION_FAILED,
  DEN_PLAY_FAILED,
  DEN_SEND_FAILED,
  GRANTS_SAVE_FAILED,
  HATCH_MODEL_SUBJECT,
  MEMORY_FORGET_FAILED,
  MEMORY_KEEP_FAILED,
  MEMORY_ON_FAILED,
  SESSION_DELETE_FAILED,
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

/** Patch the user's buddy settings section; the settings bus reconciles both mounts. */
export const useUpdateBuddySettings = createEntityMutation<SectionPatchVars<"buddy">, unknown>({
  options: (trpc) => trpc.settings.updateUserSettingsSection.mutationOptions(),
  busDriven: true, // updateUserSettingsSection emits settingsChanged; USER_BUS covers getUserSettings.
  errorToast: BUDDY_SETTINGS_SAVE_FAILED,
});

/** The care row's mute: the same `buddy.reactions` write as the Reactions switch, with its own words when it is refused. */
export const useMuteBuddy = createEntityMutation<SectionPatchVars<"buddy">, unknown>({
  options: (trpc) => trpc.settings.updateUserSettingsSection.mutationOptions(),
  busDriven: true, // updateUserSettingsSection emits settingsChanged; USER_BUS covers getUserSettings.
  errorToast: DEN_MUTE_FAILED,
});

/** Read what happened while the user was away. Opening the Den does it, and the read writes nothing: the pose it greets
 *  must not be displaced by the greeting. */
export const useGreetBuddy = createEntityMutation<inferInput<Trpc["buddy"]["greet"]>, inferOutput<Trpc["buddy"]["greet"]>>({
  options: (trpc) => trpc.buddy.greet.mutationOptions(),
  // The greeting is a read: no companion row moves, so no reader needs reconciling.
  invalidates: () => [],
  backgroundFailure: "buddyGreet",
});

/** The user's own switch. Off, every buddy door but this one, the status read and the delete refuses, so turning it off
 *  refreshes the status read only: refetching a mounted read the server now refuses would fail it. On, every read of the
 *  buddy moves. */
export const useSetBuddyOn = createEntityMutation<inferInput<Trpc["buddy"]["setOn"]>, inferOutput<Trpc["buddy"]["setOn"]>>({
  options: (trpc) => trpc.buddy.setOn.mutationOptions(),
  invalidates: (trpc, { on }) => (on ? [trpc.buddy.pathFilter()] : [trpc.buddy.status.queryFilter()]),
  errorToast: serverReason(BUDDY_ON_FAILED),
});

/** The memory switch. It also moves the companion read, which carries `memoryOn`. */
export const useSetBuddyMemoryOn = createEntityMutation<inferInput<Trpc["buddy"]["setMemoryOn"]>, inferOutput<Trpc["buddy"]["setMemoryOn"]>>({
  options: (trpc) => trpc.buddy.setMemoryOn.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.companion.queryFilter(), trpc.buddy.listMemories.queryFilter()],
  errorToast: serverReason(MEMORY_ON_FAILED),
});

export const useKeepBuddyMemory = createEntityMutation<inferInput<Trpc["buddy"]["keepMemory"]>, inferOutput<Trpc["buddy"]["keepMemory"]>>({
  options: (trpc) => trpc.buddy.keepMemory.mutationOptions(),
  // A kept fact is a host event of its own, so the companion's bond moves too.
  invalidates: (trpc) => [trpc.buddy.listMemories.queryFilter(), trpc.buddy.companion.queryFilter()],
  errorToast: serverReason(MEMORY_KEEP_FAILED),
});

export const useForgetBuddyMemory = createEntityMutation<inferInput<Trpc["buddy"]["forgetMemory"]>, inferOutput<Trpc["buddy"]["forgetMemory"]>>({
  options: (trpc) => trpc.buddy.forgetMemory.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.listMemories.queryFilter()],
  errorToast: serverReason(MEMORY_FORGET_FAILED),
});

/** The context size reads in the Den's perch and in the settings view, both under the context path. */
export const useSetBuddyContextSize = createEntityMutation<inferInput<Trpc["buddy"]["setContextSize"]>, inferOutput<Trpc["buddy"]["setContextSize"]>>({
  options: (trpc) => trpc.buddy.setContextSize.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.context.pathFilter()],
  errorToast: serverReason(CONTEXT_SIZE_FAILED),
});

/** Replace the set of actions the user allows their buddy. The hatch form states its own failure line, so it names it. */
export const useSetBuddyGrants = createEntityMutation<inferInput<Trpc["buddy"]["setGrants"]>, inferOutput<Trpc["buddy"]["setGrants"]>>({
  options: (trpc) => trpc.buddy.setGrants.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.grants.queryFilter()],
  errorToast: serverReason(GRANTS_SAVE_FAILED),
});

/** Delete a session: its workspace and history go, and a build waiting on it leaves the workload list. */
export const useDeleteBuddySession = createEntityMutation<inferInput<Trpc["buddy"]["deleteSession"]>, inferOutput<Trpc["buddy"]["deleteSession"]>>({
  options: (trpc) => trpc.buddy.deleteSession.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter(), trpc.workloads.list.pathFilter()],
  errorToast: serverReason(SESSION_DELETE_FAILED),
});

/** Delete the buddy: from here on the Den is the hatch offer again, and the buddy's model role is free. */
export const useDeleteBuddy = createEntityMutation<inferInput<Trpc["buddy"]["delete"]>, inferOutput<Trpc["buddy"]["delete"]>>({
  options: (trpc) => trpc.buddy.delete.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.pathFilter(), trpc.workloads.list.pathFilter(), trpc.connection.listBindings.queryFilter()],
  errorToast: serverReason(BUDDY_DELETE_FAILED),
});

/** Give the familiar one food: a host event of its own, which moves its mood, a stat and its bond. */
export const useFeedBuddy = createEntityMutation<inferInput<Trpc["buddy"]["feed"]>, inferOutput<Trpc["buddy"]["feed"]>>({
  options: (trpc) => trpc.buddy.feed.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.companion.queryFilter()],
  errorToast: serverReason(DEN_FEED_FAILED),
});

/** Play with the familiar's toy: the `played` host event, which grows Mischief and its bond. */
export const usePlayBuddy = createEntityMutation<inferInput<Trpc["buddy"]["play"]>, inferOutput<Trpc["buddy"]["play"]>>({
  options: (trpc) => trpc.buddy.play.mutationOptions(),
  invalidates: (trpc) => [trpc.buddy.companion.queryFilter()],
  errorToast: serverReason(DEN_PLAY_FAILED),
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
