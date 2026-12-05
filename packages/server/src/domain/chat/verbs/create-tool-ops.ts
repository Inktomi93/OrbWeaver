// Tool execution resolves the frozen host's actual role before building its execution frame.

import type { Principal } from "@orb/contracts/identity";
import type { UserId } from "@orb/kit/ids";
import type { BoundToolExecution, ChatToolOps, ChatToolSet } from "../contract/engine-context.ts";

import type { ChatToolAdapter } from "../contract/tool-adapter.ts";

/** Adapt tool-use into chat through typed closures over the concrete resolved set.
 * The host Principal resolves before the request is built (D152). */

export function buildChatToolOps<TSet>(toolUse: ChatToolAdapter<TSet>, resolveHostPrincipal: (userId: UserId) => Promise<Principal>): ChatToolOps {
  return {
    resolveTools: (driverUserId, names): ChatToolSet => {
      const set = toolUse.resolveTools(driverUserId, names);
      return {
        toToolDefinitions: () => toolUse.toToolDefinitions(set),
        prepareExecution: async (frame): Promise<BoundToolExecution> => {
          const exec = {
            principal: await resolveHostPrincipal(frame.runAsUserId),
            triggeredBy: frame.triggeredBy,
            attachReplyPictures: frame.attachReplyPictures,
            chatId: frame.chatId,
            membership: frame.membership,
            turnId: frame.turnId,
            automationDepth: frame.automationDepth,
            signal: frame.signal,
          };
          return (calls) => toolUse.executeToolCalls(set, calls, exec);
        },
      };
    },
  };
}
