// verbs: the buddy's connection tools, registered at compose on the chat area of the tool-use registry's agent
// partition (D363, D366). A chat tool gets the human its buddy acts for and no workspace, so these read no session.
//
// SECURITY: each call resolves the caller's own agent (refused while the buddy is off or unhatched) and asks
// `canAgent` for `propose` over a standing read at that moment. The tools reach the connection domain only through its
// two agent views, which dial nothing, resolve no host name and read no credential, and which answer for the human's
// own Principal, so the buddy sees and drafts only what that human's own doors show. No buddy tool can test a
// connection, list a server's models, see a key or reach an admin provider verb. A draft names no key: an admitted one
// is stored through `writeDraft`, which re-reads the grant and parses it again, and the user applies it from a host
// card and types any key into the app's own key form.

import type { AgentAction, Principal } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import type { ToolHandlerResult } from "@orb/contracts/tool-use";
import { z } from "zod";
import type { BuddyContext, BuddyService, RegisterAgentTool } from "../contract/service.ts";
import { selectAgentGrants } from "../persistence/grants.ts";
import { readAgentStanding, requireCallerAgent } from "../substrate/agent.ts";

const connectionsArgs = z.strictObject({});
const draftConnectionArgs = z.strictObject({
  draft: z
    .string()
    .min(1)
    .describe("The new connection as a JSON object: providerId, baseUrl (null when the provider fixes it), model, and optional label, api and declared."),
});

// Why the caller's buddy may not take `action` now, or `undefined` when it may.
async function agentRefusal(ctx: BuddyContext, principal: Principal, action: AgentAction): Promise<string | undefined> {
  const agentUserId = await requireCallerAgent(ctx, principal.userId);
  const verdict = ctx.canAgent(await readAgentStanding(ctx, agentUserId, principal.userId, selectAgentGrants(ctx.db, agentUserId)), action);
  return verdict.allowed ? undefined : `refused: ${agentRefusalLabel(verdict.refusal, action)}`;
}

async function readCatalog(ctx: BuddyContext, principal: Principal): Promise<ToolHandlerResult> {
  const refused = await agentRefusal(ctx, principal, "propose");
  return refused === undefined ? { ok: true, value: await ctx.readConnectionCatalog(principal) } : { ok: false, error: `connections: ${refused}` };
}

type WriteDraft = BuddyService["writeDraft"];

// The draft is judged by the op the card's review runs too, so what this answers is what the card shows. Only the
// admitted draft is stored, as the check parsed it.
async function draftConnection(
  ctx: BuddyContext,
  writeDraft: WriteDraft,
  principal: Principal,
  args: z.infer<typeof draftConnectionArgs>,
): Promise<ToolHandlerResult> {
  const refused = await agentRefusal(ctx, principal, "propose");
  if (refused !== undefined) {
    return { ok: false, error: `draft_connection: ${refused}` };
  }
  let draft: unknown;
  try {
    draft = JSON.parse(args.draft);
  } catch (err) {
    if (err instanceof SyntaxError) {
      return { ok: false, error: "draft_connection: the draft is not JSON" };
    }
    throw err;
  }
  const check = await ctx.checkConnectionDraft(principal, draft);
  if (!check.admitted) {
    return { ok: false, error: `draft_connection: the draft is refused: ${check.issues.join("; ")}` };
  }
  const written = await writeDraft({ principal, kind: "connection", value: check.draft });
  if (written.kind === "refused") {
    return { ok: false, error: `draft_connection: the draft is refused: ${written.issues.join("; ")}` };
  }
  return {
    ok: true,
    value: {
      draftId: written.draftId,
      providerLabel: check.providerLabel,
      endpoint: check.endpoint,
      keyNeed: check.keyNeed,
      waiting: "on the user's approval screen",
    },
  };
}

/** The verb that stores a draft is injected by the service, so this verb never imports another verb. */
export function createRegisterConnectionTools(ctx: BuddyContext, writeDraft: WriteDraft): (register: RegisterAgentTool<"chat">) => void {
  return (register) => {
    register({
      name: "connections",
      source: "agent",
      area: "chat",
      description:
        "List the model providers your user may add a connection on, and the connections they have: provider, model and server. Keys, test results and model lists are never shown.",
      argsSchema: connectionsArgs,
      handler: (_args, exec) => readCatalog(ctx, exec.principal),
    });
    register({
      name: "draft_connection",
      source: "agent",
      area: "chat",
      description:
        "Draft a new connection for your user. The host checks it; a draft that passes waits on the user's approval screen, where they apply it and type any key into the app's own key form. Never put a key in a draft.",
      argsSchema: draftConnectionArgs,
      handler: (args, exec) => draftConnection(ctx, writeDraft, exec.principal, args),
    });
  };
}
