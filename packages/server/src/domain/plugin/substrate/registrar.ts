// domain/plugin/substrate/registrar — the pure marshalling + gate logic the compose registrar bundle wires
// onto the automation fan-out (`subscribeEvent`) and chat's prompt-transform registry (`registerTransform`).
// Homed here (not inline in compose) so the SECURITY-load-bearing bits are one-home + unit-testable: the event
// field-cap (a DoS backstop before a typed fact crosses into an untrusted guest) and the transform §6 host-gate
// (a plugin transform attaches ONLY to a chat the installer HOSTS — the process-global registry is chat-blind).
// Both operate only on `@orb/contracts/*` shapes (below server), so this stays a leaf — the PluginTriggerSubscriber
// ASSEMBLY (which references the automation DOMAIN's contract) stays at compose, the one cross-domain wiring seam.

import type { TriggerFact } from "@orb/contracts/automation";
import type { PromptTransform, PromptTransformOutcome, PromptTransformSource } from "@orb/contracts/chat";
import { DEADLINE_ABORT_REASON } from "@orb/contracts/chat";
import type { PluginHandlerRef, PluginTransformRegistration } from "@orb/contracts/plugin";
import { pluginTransformAnswerSchema } from "@orb/contracts/plugin";
import type { ChatId } from "@orb/kit/ids";
import type { Logger } from "#foundation/observability";
import { logPluginFailure } from "./failure-log.ts";

/** Truncate a delivered fact's message content to `maxContentChars` BEFORE it is JSON-marshalled into the guest
 *  realm (the load-bearing field-cap — the sandbox's whole-payload inbound byte cap is only the coarse backstop;
 *  a normal-but-large message must not bloat the guest heap or trip the coarse cap). Only `message.content` is
 *  unbounded on a TF-1 fact; every other leaf is a scalar/short id. Returns the SAME fact object when under cap
 *  (no needless copy). Char-length is the ~16 KiB-class approximation (bytes ≥ chars — conservative). */
export function capFactContent(fact: TriggerFact, maxContentChars: number): TriggerFact {
  if (fact.message === undefined || fact.message.content.length <= maxContentChars) {
    return fact;
  }
  return { ...fact, message: { ...fact.message, content: fact.message.content.slice(0, maxContentChars) } };
}

/** Build ONE D50 `PromptTransform` from a collected plugin transform registration, in the caller-assigned plugin
 *  order band (1000+). The `apply`:
 *   1. §6 SCOPE GATE — `isInstallerHost(env.chatId)` false ⇒ pass the draft through UNCHANGED (fail-closed: the
 *      registry is process-global + chat-blind, so a plugin transform must never rewrite — nor leak into the
 *      guest — a draft in a chat the installer does not host; the plugin analog of a rule's chatId self-guard).
 *   2. RE-ENTER the guest with ONE `{draft, env}` object (the single-arg host→guest seam), at the cascade depth of the
 *      turn the transform runs in. A throw/timeout is contained by the registry's own 250 ms bound + skip (D53). The
 *      sandbox classifies the guest's value ({@link pluginTransformAnswerSchema}): its string is the new draft, its
 *      `{abort}` ends the turn through the registry, and any other value is a skip. */
export function buildPluginPromptTransform(
  reg: PluginTransformRegistration,
  deps: {
    readonly id: string;
    readonly source: PromptTransformSource;
    readonly slug: string;
    readonly order: number;
    readonly isInstallerHost: (chatId: ChatId) => Promise<boolean>;
    readonly invoke: (handler: PluginHandlerRef, argsJson: string, automationDepth: number, signal: AbortSignal) => Promise<string>;
    readonly logger: Logger;
  },
): PromptTransform<AbortSignal> {
  return {
    id: deps.id,
    source: deps.source,
    point: reg.point,
    order: deps.order,
    // A thrown guest handler is logged by the resident `invoke`, and a deadline overrun by the abort listener below.
    logsOwnFailures: true,
    apply: async (draft, env, signal): Promise<PromptTransformOutcome> => {
      // The registry skips its own generic warning for a deadline overrun, so this is the one line for it. The
      // listener goes on BEFORE the host read: the deadline can fire during that await.
      let reported = false;
      const reportDeadline = (): void => {
        if (!reported && signal.reason === DEADLINE_ABORT_REASON) {
          reported = true;
          logPluginFailure(deps.slug, "prompt-deadline", `prompt transform '${reg.name}' exceeded its deadline`, deps.logger);
        }
      };
      signal.addEventListener("abort", reportDeadline, { once: true });
      if (!(await deps.isInstallerHost(env.chatId))) {
        return draft;
      }
      if (signal.aborted) {
        reportDeadline();
        return draft;
      }
      // The guest reads `{chatId, vars}`; the turn's depth is the host's and never a field the guest sees.
      const answered = await deps.invoke(reg.handler, JSON.stringify({ draft, env: { chatId: env.chatId, vars: env.vars } }), env.automationDepth, signal);
      const answer = pluginTransformAnswerSchema.safeParse(JSON.parse(answered));
      if (!answer.success) {
        // Empty is the registry's skip, which warns once.
        return "";
      }
      switch (answer.data.kind) {
        case "draft":
          return answer.data.text;
        case "abort":
          return { abort: answer.data.reason };
        case "none":
          return "";
        default: {
          const exhaustive: never = answer.data;
          throw new Error(`plugin transform: unknown answer ${JSON.stringify(exhaustive)}`);
        }
      }
    },
  };
}
