// Each activation keeps its own installer ceiling and disposable registration handles.

import type { InvocationChat, PluginHandlerRef } from "@orb/contracts/plugin";
import { PLUGIN_CASCADE_DEPTH_MAX, PLUGIN_READ_CONTENT_MAX_CHARS, pluginToolWireName } from "@orb/contracts/plugin";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { createDetachedSupervision, spanText } from "#foundation/observability";
import type { PluginRegistrarDeps, PluginRegistrarOps } from "../contract/registrar-ops.ts";
import { buildPluginPromptTransform, capFactContent } from "../substrate/registrar.ts";
import { pluginTransformId } from "../substrate/registrations.ts";

const PLUGIN_TRANSFORM_ORDER_BASE = 1000;
/** Bind registration identity, host gating and supervised event delivery to the process registries. */
export function createPluginRegistrarOps(deps: PluginRegistrarDeps): PluginRegistrarOps {
  const { superviseDetached } = createDetachedSupervision(deps.logger, deps.traces);
  let pluginTransformSeq = 0;
  const { pluginSubscribers } = deps;
  return {
    registerTool: (reg, invoke, scope) =>
      deps.toolUse.registerPluginTool({
        name: pluginToolWireName(scope.slug, reg.name),
        ...(reg.displayName === undefined ? {} : { displayName: reg.displayName }),
        ...(reg.replayHistory === undefined ? {} : { replayHistory: reg.replayHistory }),
        description: reg.description,
        parameters: reg.parameters,
        installer: scope.installer,
        invoke: (argsJson, invocationScope, signal) => invoke(reg.handler, argsJson, invocationScope, signal),
        // PL-C captures the installer; the turn caller's seat grants this ceiling nothing.
        resolveInstallerAuthority: (chatId) => deps.resolveChatAuthority(scope.installer, chatId),
      }),
    registerTransform: (reg, invoke, scope): ReturnType<PluginRegistrarOps["registerTransform"]> => {
      const id = pluginTransformId(scope.slug, reg.name, pluginTransformSeq);
      const transform = buildPluginPromptTransform(reg, {
        logger: deps.logger,
        id,
        source: { name: scope.displayName, ownerId: scope.installer.userId },
        slug: scope.slug,
        order: PLUGIN_TRANSFORM_ORDER_BASE + pluginTransformSeq,
        isInstallerHost: async (chatId) => (await deps.resolveChatAuthority(scope.installer, chatId)).canWrite,
        // The guest call runs at the turn's own depth, so what a transform writes stamps one deeper.
        invoke: (handler, argsJson, automationDepth, signal) => invoke(handler, argsJson, { chat: null, automationDepth }, signal),
      });
      pluginTransformSeq += 1;
      deps.promptTransforms.register(transform);
      return { unregister: () => deps.promptTransforms.unregister(id) };
    },
    subscribeEvent: (subscriptions, invoke, scope): ReturnType<PluginRegistrarOps["subscribeEvent"]> => {
      const refsByType = new Map<string, PluginHandlerRef[]>();
      for (const sub of subscriptions) {
        const refs = refsByType.get(sub.type) ?? [];
        refs.push(sub.handler);
        refsByType.set(sub.type, refs);
      }
      const unregister = pluginSubscribers.register({
        installer: scope.installer.userId,
        declaredEvents: new Set(subscriptions.map((s) => s.type)),
        matchAutomationEvents: scope.matchAutomationEvents,
        deliver: (fact, automationDepth) => {
          const refs = refsByType.get(fact.type);
          if (refs === undefined) {
            return;
          }
          // A fact this installer's own plugin command raised runs its handlers one cascade level deeper than that
          // command, and past the bound it is not delivered: the bound a pubsub emit meets (plugin-event-bus.ts).
          const cause = deps.cascadeCause();
          const cascadeDepth = cause?.installer === scope.installer.userId ? cause.cascadeDepth + 1 : 0;
          if (cascadeDepth > PLUGIN_CASCADE_DEPTH_MAX) {
            deps.logger.warn(
              { pluginSlug: scope.slug, eventType: fact.type, cascadeDepth },
              "plugin event not delivered: its own plugin command raised it past the cascade depth bound",
            );
            return;
          }
          const argsJson = JSON.stringify(capFactContent(fact, PLUGIN_READ_CONTENT_MAX_CHARS));
          // Delivery rechecks the installer after fan-out admission; a departure or a disable while queued admits no guest.
          superviseDetached(deps.newEventId(), "plugin.event.deliver", { eventType: fact.type, pluginSlug: spanText(scope.slug) }, async () => {
            let eventChat: InvocationChat | null = null;
            if (fact.chatId !== null) {
              // A malformed guest-wire chat id names no room the installer can read, so nothing is delivered.
              const parsed = typeIdSchema(ID_PREFIX.chat).safeParse(fact.chatId);
              if (!parsed.success) {
                return;
              }
              const factChatId = parsed.data;
              const authority = await deps.resolveChatAuthority(scope.installer, factChatId);
              if (!authority.canRead) {
                return;
              }
              eventChat = { chatId: factChatId, canWrite: authority.canWrite };
            }
            // A chat-less fact (a library write) still runs at its own depth, so what the handler writes stamps one deeper.
            const invocationScope = { chat: eventChat, automationDepth };
            // A rejected handler is already logged with its plugin and cause by the resident `invoke`, so it is
            // not rethrown here (that would log the same failure twice).
            await Promise.allSettled(refs.map((handler) => invoke(handler, argsJson, invocationScope, cascadeDepth)));
          });
        },
      });
      return { unregister };
    },
  };
}
