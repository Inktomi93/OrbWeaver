// Runtime capability decisions keep the caller-selected funder separate from the room's host-owned vector space.

import type { BindingActor } from "@orb/contracts/inference";
import { RERANK_FLOOR, windowForPreset } from "@orb/contracts/inference";
import type { NoConnectionError, Resolved, RoleClientsWithSignal, WordedIntentOp } from "@orb/inference";
import { generationReadOf, turnRouteOf, unavailableRefusal } from "@orb/inference";
import type { UserId } from "@orb/kit/ids";
import type { ChatContext } from "../contract/context.ts";
import type { ChatConnectionOps, ChatInferenceDeps, ChatInferenceOps } from "../contract/runtime-inference.ts";

/** The two model-window FACTS memory reads off the funder's role clients (§7.5-1b): the summarize model's window
 *  sizes the digest token guard; the embed model's input cap bounds a segment. A task with no window is
 *  `NoConnectionError` — the honest refusal, never a default window. The summarize window is the one the call sends:
 *  the route a summarize item with the Utility preset goes out on, and on a route whose window the request sets, the
 *  preset's Max context (`windowForPreset`).
 */

function createTaskWindowReaders(deps: {
  readonly roleClientsFor: (...args: Parameters<ChatInferenceDeps["roleClientsFor"]>) => Promise<Pick<RoleClientsWithSignal, "resolved">>;
  readonly availability: ChatConnectionOps["availability"];
  readonly resolveHostPrincipal: ChatInferenceDeps["resolveHostPrincipal"];
  readonly resolveUtilityPresetParams: ChatInferenceDeps["resolveUtilityPresetParams"];
  readonly wordedIntent: ChatInferenceDeps["wordedIntent"];
}): { readonly summarize: ChatContext["summarizerContextTokens"]; readonly embed: ChatContext["embedContextTokens"] } {
  // `resolved()` reads null for every reason the task cannot run; the availability verdict names the first one,
  // so the funder is told what to fix instead of always "nothing is bound".
  const refusalFor = async (funderUserId: UserId, task: "summarize" | "embed", signal: AbortSignal): Promise<NoConnectionError> => {
    const verdict = await deps.availability({ task, principal: await deps.resolveHostPrincipal(funderUserId), signal, reach: "full" });
    return unavailableRefusal(task, verdict.available ? "no-connection" : verdict.cause);
  };
  return {
    summarize: async (funderUserId, signal): Promise<number> => {
      const resolved = await (await deps.roleClientsFor(funderUserId)).resolved("summarize", signal);
      if (resolved === null) {
        throw await refusalFor(funderUserId, "summarize", signal);
      }
      if (resolved.capability.kind !== "generation") {
        throw unavailableRefusal("summarize", "requirement-unmet");
      }
      const preset = await deps.resolveUtilityPresetParams(funderUserId);
      const params = await deps.wordedIntent(resolved, preset ?? {});
      const route = turnRouteOf(resolved, { params, tools: false, terminal: false, continues: false });
      return windowForPreset(generationReadOf(route.connection), preset?.maxContextTokens).generation.context.window;
    },
    embed: async (funderUserId, signal): Promise<number> => {
      const resolved = await (await deps.roleClientsFor(funderUserId)).resolved("embed", signal);
      if (resolved === null) {
        throw await refusalFor(funderUserId, "embed", signal);
      }
      if (resolved.capability.kind !== "embedding") {
        throw unavailableRefusal("embed", "requirement-unmet");
      }
      return resolved.capability.embedding.maxInputTokens;
    },
  };
}

/**
 * Smart's Utility arbiter on the funder's bound row, or null when that row cannot answer it. The arbiter is
 * structured output only, so the route its call goes out on must carry a structured payload at all (the turn route's
 * `structured`, asked with the Utility preset). Null is the round's visible degrade, never a free-text call. How it
 * rides is the plan's. Its window is that route's: the Utility preset's Max context on a route whose window the
 * request sets.
 */
async function speakerArbiterFor(
  roles: Pick<RoleClientsWithSignal, "resolved" | "structured">,
  signal: AbortSignal,
  preset: Awaited<ReturnType<ChatInferenceDeps["resolveUtilityPresetParams"]>>,
  wordedIntent: WordedIntentOp,
): ReturnType<ChatContext["resolveSpeakerArbiter"]> {
  const view = await roles.resolved("structured", signal);
  if (view?.capability.kind !== "generation") {
    return null;
  }
  const params = await wordedIntent(view, preset ?? {});
  const route = turnRouteOf(view, { params, tools: false, terminal: false, continues: false, structured: {} });
  if (route.structured.length === 0) {
    return null;
  }
  return {
    structured: (inputs, opts) => roles.structured(inputs, opts),
    contextTokens: windowForPreset(generationReadOf(route.connection), preset?.maxContextTokens).generation.context.window,
  };
}

/** Bind chat's capability and availability rules to the runtime's injected ports. */
export function createChatInferenceOps(deps: ChatInferenceDeps): ChatInferenceOps {
  const resolveChatFor = async (funderUserId: UserId, signal: AbortSignal, actor?: BindingActor): Promise<Resolved<"chat">> => {
    const { resolved } = await deps.connection.resolve({
      task: "chat",
      principal: await deps.resolveHostPrincipal(funderUserId),
      signal,
      reach: "full",
      ...(actor === undefined ? {} : { actor }),
    });
    return resolved as Resolved<"chat">;
  };
  const taskWindows = createTaskWindowReaders({
    roleClientsFor: deps.roleClientsFor,
    availability: deps.connection.availability,
    resolveHostPrincipal: deps.resolveHostPrincipal,
    resolveUtilityPresetParams: deps.resolveUtilityPresetParams,
    wordedIntent: deps.wordedIntent,
  });
  return {
    resolveChat: (params) => resolveChatFor(params.funderUserId, params.signal),
    resolveConnection: ({ funderUserId, actor, signal }) => resolveChatFor(funderUserId, signal, actor),
    checkSendAvailability: async ({ funderUserId, signal }) =>
      deps.connection.availability({ task: "chat", principal: await deps.resolveHostPrincipal(funderUserId), signal, reach: "full" }),
    summarizerContextTokens: taskWindows.summarize,
    embedContextTokens: taskWindows.embed,
    summarizeAvailability: async (funderUserId, signal) =>
      deps.connection.availability({ task: "summarize", principal: await deps.resolveHostPrincipal(funderUserId), signal, reach: "full" }),
    summarize: async (funderUserId, ...args) => (await deps.roleClientsFor(funderUserId)).summarize(...args),
    resolveSpeakerReranker: async (funderUserId, signal): ReturnType<ChatInferenceOps["resolveSpeakerReranker"]> => {
      const roles = await deps.roleClientsFor(funderUserId);
      const view = await roles.resolved("rerank", signal);
      // A reranker on its first download would hold the turn for it, so the pick degrades now, the download carries
      // on, and the next turn ranks with the ready model.
      if (view === null || (await deps.speakerRerankerDownloading(funderUserId, signal))) {
        return null;
      }
      const capability = view.capability.kind === "rerank" ? view.capability.rerank : RERANK_FLOOR;
      return { capability, rerank: (query, documents, opts) => roles.rerank(query, documents, opts) };
    },
    resolveSpeakerArbiter: async (funderUserId, chatId, signal): ReturnType<ChatInferenceOps["resolveSpeakerArbiter"]> => {
      const arbiter = await speakerArbiterFor(
        await deps.roleClientsFor(funderUserId),
        signal,
        await deps.resolveUtilityPresetParams(funderUserId),
        deps.wordedIntent,
      );
      if (arbiter === null) {
        return null;
      }
      const onObservedResult = deps.beginObservation({ chatId, turnId: deps.newChatTurnId(), sourceMessageId: null, sourceVariantId: null });
      return { ...arbiter, structured: (inputs, opts) => arbiter.structured(inputs, { ...opts, onObservedResult }) };
    },
  };
}
