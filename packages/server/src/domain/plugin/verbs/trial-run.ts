// verbs: trialRun and getLogBySlug — the plugin host as a buddy's `run` and `logs plugin` reach it (D364).
//
// trialRun is a dev install nothing else sees. The bundle meets the install funnel's own parse, and its `main.js`
// activates in a fresh broker instance for the caller: the bridge is the caller's, the grants are the manifest's
// declared capabilities, and the D349 share is the given owner's, the buddy's agent principal. It registers nothing on
// any registrar, so no chat, rule or surface ever reaches it. It runs the one call it was asked for and is disposed on
// every path: a clean run, a failed activation, a handler throw, a call the host ended and a caller that gave up.
//
// SECURITY: nothing a dev run does may change the user's data, reach the network or spend, because no consent screen
// stood in front of it (D364: nothing installs while the user is away). The instance is reads-only, so its activation
// and its call run as trial calls: every grant answers for reads, and the ONE write a trial admits is `ui.setState`
// into the plugin's own in-memory surface-state plane, so a page can publish its opening state. That plane, and the
// slug every identity-keyed read keys on, are the id minted for the run — never the bundle's own — and the plane is
// cleared on every path below; the phase refuses every other write and
// spend, so storage, notifications, `llm.quiet` and `net.fetch` stay shut. The instance takes no net hosts and no chat.
// What a declared read cap reads reaches the buddy's context; that is the user's own data under the `test-run` grant
// the user gave the buddy.
//
// getLogBySlug answers `null` for a slug the caller holds no plugin under, whoever else holds one.

import type { PluginInstance, PluginLogView, PluginTrialRegistrations } from "@orb/contracts/plugin";
import type { PluginTrialOutcome } from "#src/ports/plugin.needs.ts";
import type { GetLogBySlugParams, TrialRunParams } from "../contract/params.ts";
import type { PluginContext, PluginService } from "../contract/service.ts";
import { getByOwnerSlug } from "../persistence/plugins.ts";
import { buildPluginBridge } from "../substrate/bridge.ts";
import { parseBundle } from "../substrate/manifest.ts";

function registrationsOf(instance: PluginInstance): PluginTrialRegistrations {
  return {
    tools: instance.tools.map(({ name }) => name),
    transforms: instance.transforms.map(({ name, point }) => `${name} (${point})`),
    events: instance.events.map(({ type }) => type),
    surfaces: instance.surfaces.map(({ id }) => id),
    commands: instance.commands.map(({ name }) => name),
    displayTransforms: instance.displayTransforms.map(({ name }) => name),
    macros: instance.macros.map(({ name }) => name),
    pubsub: instance.pubsub.map(({ emitterSlug, name }) => `${emitterSlug}/${name}`),
  };
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function parsedJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return false;
    }
    throw error;
  }
}

export function createTrialRun(ctx: PluginContext): PluginService["trialRun"] {
  return async ({ caller, owner, bundle, call, signal }: TrialRunParams): Promise<PluginTrialOutcome> => {
    let parsed: ReturnType<typeof parseBundle>;
    try {
      parsed = parseBundle(bundle);
    } catch (error) {
      return { kind: "refused", error: errorText(error) };
    }
    if (call.kind === "tool" && !parsedJson(call.args)) {
      return { kind: "refused", error: "the tool's arguments are not JSON" };
    }
    const { manifest, mainJs } = parsed;
    // The trial's identity is minted, never persisted: it keys the plugin's own surface-state plane so a page can
    // publish its opening state, and it is the slug every identity-keyed read keys on, so a bundle naming an installed
    // plugin's slug in its manifest reads that plugin's namespace nowhere. The plane is cleared on every path out.
    const trialId = ctx.newPluginId();
    try {
      const created = await ctx.host.createInstance({
        mainJs,
        reloadMainJs: () => Promise.resolve(mainJs),
        owner,
        grants: manifest.capabilities,
        bridge: buildPluginBridge(ctx.ops, caller.userId, { id: trialId, name: manifest.name, slug: trialId }, ctx.belts),
        chat: null,
        label: manifest.id,
        readsOnly: true,
      });
      if (!created.ok) {
        return { kind: "activation-failed", error: created.error, log: created.log };
      }
      const { instance } = created;
      try {
        const registrations = registrationsOf(instance);
        const answer = call.kind === "activate" || signal.aborted ? undefined : await callOnce(ctx, instance, call, signal);
        return { kind: "ran", registrations, log: ctx.host.readLog(instance), ...(answer === undefined ? {} : { call: answer }) };
      } finally {
        ctx.host.dispose(instance);
      }
    } finally {
      ctx.surfaceState.clearForPlugin(trialId);
    }
  };
}

type TrialAnswer = NonNullable<Extract<PluginTrialOutcome, { readonly kind: "ran" }>["call"]>;

// One tool or command handler, run once; a throw, an end the host forced and a cancel are its answer.
async function callOnce(
  ctx: PluginContext,
  instance: PluginInstance,
  call: Exclude<TrialRunParams["call"], { readonly kind: "activate" }>,
  signal: AbortSignal,
): Promise<TrialAnswer> {
  const handler =
    call.kind === "tool" ? instance.tools.find(({ name }) => name === call.name)?.handler : instance.commands.find(({ name }) => name === call.name)?.onRun;
  if (handler === undefined) {
    return { ok: false, error: `the plugin registered no ${call.kind} ${call.name}` };
  }
  // A command's one argument is the object a human run passes, with no typed values and an empty rest.
  const argsJson = call.kind === "tool" ? call.args : JSON.stringify({ args: "", values: {} });
  try {
    // `display` leaves a refused run's owed strike unpaid (a trial is not a write path); the binding's reads-only
    // authority turns the call into a trial either way.
    return { ok: true, value: await ctx.host.invoke(instance, handler, argsJson, { chat: null, automationDepth: 0 }, signal, "display") };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
}

export function createGetLogBySlug(ctx: PluginContext, getLog: PluginService["getLog"]): PluginService["getLogBySlug"] {
  return async ({ caller, slug }: GetLogBySlugParams): Promise<readonly PluginLogView[] | null> => {
    const owned = await getByOwnerSlug(ctx.db, caller.userId, slug);
    return owned === undefined ? null : await getLog({ caller, pluginId: owned.id });
  };
}
