// domain/plugin/substrate/plugin-macros — the PLUGIN MACRO plane. One
// process-wide registry of `{installer → the macros their enabled plugins registered}`, plus the per-turn
// RESOLUTION that turns each into a `UserMacroDef` the ONE kit macro engine registers as data.
//
// WHY A PRE-RESOLVE AND NOT A HANDLER, stated where the next reader will ask: `MacroHandler` in
// `@orb/kit/macro` is SYNCHRONOUS by contract (`(args, ctx) => string`) and a guest invoke is not. Making the
// engine async to admit plugin macros would reshape every render seam in the app for one feature — and would
// mean a second evaluation model beside the one every builtin, preset and game macro already shares. So the
// guest is invoked ONCE per turn, BEFORE the render, and its answer becomes the macro's BODY. That is exactly
// what "kit/macro stays the ONE engine; plugin macros are DATA registered into it" means, mechanically.
//
// THE CONSEQUENCE, NAMED: a plugin macro takes no ARGUMENTS. An arg-taking macro would need the engine to call
// back into the guest at substitution time — the async call the engine cannot make. It is ST's own
// `registerMacro(key, value)` shape and it is a complete feature, not a stub; an arg-taking variant would be a
// different (and much larger) design about making the engine async, not a widening of this file.
//
// THE THREE BELTS every resolution carries:
//   1. SCOPE — resolution is keyed by the TURN AUTHOR, so a turn only ever renders macros from plugins that
//      author installed themselves. There is no process-global reach to gate (contrast the D50 transform
//      registry, which is chat-blind and therefore needs `isInstallerHost`).
//   2. DEADLINE — the whole per-turn resolution races `PLUGIN_MACRO_RESOLVE_DEADLINE_MS`; a slow or throwing
//      guest resolves to "" for that turn (degrade-never-throw, the law the entire macro plane obeys). A
//      broken plugin macro renders empty; it never eats the turn. A plugin's macros run one at a time on its one
//      runtime, so each has its own share of the deadline, the k-th of n ending at k/n of it: a stalled macro is
//      given up on at its share, the host ends its invocation, and the next one runs on what is left.
//   3. D378 — the guest's answer is `neutralizeMacros`'d before it becomes a body. Plugin-authored text is
//      entering a macro-EXECUTION plane (`ctx.resolve` runs over a user-macro body), and
//       D378 requires the house primitive at exactly that write boundary.

import { DEADLINE_ABORT_REASON } from "@orb/contracts/chat";
import type { PluginInvocationScope, PluginMacroRegistration } from "@orb/contracts/plugin";
import { PLUGIN_TOOL_NAME_PREFIX, pluginToolWireName } from "@orb/contracts/plugin";
import { errorMessage } from "@orb/kit/error-message";
import { DomainConflictError } from "@orb/kit/errors";
import type { ChatId, PluginId, UserId } from "@orb/kit/ids";
import type { UserMacroDef } from "@orb/kit/macro";
import { neutralizeMacros } from "@orb/kit/macro";
import type { ScheduleOp } from "@orb/kit/time";
import type { Logger } from "#foundation/observability";
import type { PluginMacroAlias, PluginMacroDefs, PluginMacroNames } from "#src/ports/plugin.needs.ts";
import type { PluginInvokeHandler, PluginMacroRegistry, PluginRegistrationHandle } from "../contract/ops.ts";
import { logPluginFailure } from "./failure-log.ts";

/** The wall-clock bound on ONE turn's whole plugin-macro resolution (every plugin in parallel, each plugin's macros
 *  on their shares of it). It
 *  is the ASSEMBLY deadline the design names, and it is deliberately larger than the 250 ms per-transform
 *  `PROMPT_TRANSFORM_DEADLINE_MS`: this races the fan of a user's macros ONCE per turn rather than a single
 *  step in an ordered fold, and it is charged to the author's own turn latency. Overrun ⇒ every unresolved
 *  macro renders "" for that turn (the same shape a slow guest gets from the transform seam's skip). */
const PLUGIN_MACRO_RESOLVE_DEADLINE_MS = 1000;

/** The most macros one plugin may register. A macro is a per-turn guest invoke, so the count is a per-turn
 *  latency budget as much as a namespace budget; ST plugins register a handful. */
const PLUGIN_MACROS_MAX = 16;

/** ONE registered plugin macro as the registry holds it: the host-NAMESPACED name, the guest handle, and the
 *  per-plugin invoker activation closed over. */
interface RegisteredMacro {
  readonly pluginId: PluginId;
  readonly slug: string;
  readonly name: string;
  /** The LEGACY spelling of {@link RegisteredMacro.name}, or `null` when the slug carries no hyphen and the
   *  two spellings coincide. Carried per macro so the degrade alias below costs no second flatten at
   *  resolution time and no second source of truth about what the old name was. */
  readonly legacyName: string | null;
  readonly description: string;
  readonly resolve: (scope: PluginInvocationScope, signal: AbortSignal) => Promise<string>;
}

/** The host namespace a plugin macro's name lands in. The slug is HOST knowledge (derived from the
 *  re-validated manifest), so a guest can neither shadow a builtin (`{{char}}`) nor collide with another
 *  plugin; hyphens are illegal in the middle of a macro name run, so the slug's are transliterated.
 *
 *  IT DELEGATES TO THE TOOL MINT AND THAT IS THE POINT. This used to spell the flattening a second
 *  time (`slug.replaceAll("-", "_")`), which meant the macro plane and the tool plane were two homes for ONE
 *  namespace rule — and when the tool mint was made injective, the drift would have been silent in both
 *  directions. `pluginToolWireName` is the one mint (`contracts/plugin/registrations.ts`, where the
 *  injectivity proof lives); this function is the macro plane's NAME for it, not a second rule. The two
 *  planes are separate registries, so the identical string in each is not a collision. */
export function pluginMacroName(slug: string, guestName: string): string {
  return pluginToolWireName(slug, guestName);
}

/** The LEGACY spelling of {@link pluginMacroName} — the slug's hyphens folded to a SINGLE underscore.
 *
 *  THIS IS A DEGRADE PATH, NOT A SECOND MINT, and the distinction is the whole reason it may exist: nothing
 *  ever MINTS this name, and no registry key is derived from it. It exists only because a plugin macro's name
 *  is USER-TYPED CONTENT — a host writes `{{plugin_oracle_deck_omen}}` into a persona note, a scenario line or
 *  an author's note, and that prose is not a row this app may rewrite (unlike the `ToolCallRecord.name` and
 *  `run_tool` arm spellings, which the boot migrations do rewrite). Renaming the macro with no fallback
 *  would silently render those references as "" — the exact silent-loss class the owner ruled against.
 *
 *  The fallback is applied ONLY at `resolveForTurn`, ONLY when the legacy spelling is claimed by exactly one
 *  of the author's own macros, and ONLY when it does not shadow a live name (see the alias fold below). An
 *  ambiguous legacy name — which is precisely the legacy mint's defect — stays unresolved, i.e.
 *  exactly today's behaviour. Returns `null` when the slug has no hyphen and the two spellings coincide. */
export function pluginMacroLegacyName(slug: string, guestName: string): string | null {
  if (!slug.includes("-")) {
    return null;
  }
  return `${PLUGIN_TOOL_NAME_PREFIX}${slug.replaceAll("-", "_")}_${guestName}`;
}

/** Race one guest resolution against its share of the deadline. Resolves to `null` on ANY failure — a throw, a
 *  rejected invoke, or the deadline — because every one of them means the same thing to a render: this macro
 *  has no value this turn. The caller turns `null` into an empty body rather than dropping the macro, so a
 *  reference to it still renders (as "") instead of re-emitting raw `{{…}}` bytes into the prompt. */
async function resolveOne(macro: RegisteredMacro, scope: PluginInvocationScope, deadline: Promise<null>, logger: Logger): Promise<string | null> {
  // Aborted on the deadline: the host ends the invocation, whose rejection is no strike unless its CPU window ended it first.
  const orphan = new AbortController();
  try {
    const answer = await Promise.race([macro.resolve(scope, orphan.signal), deadline]);
    if (answer === null) {
      orphan.abort(DEADLINE_ABORT_REASON);
      logPluginFailure(macro.slug, "macro-deadline", `macro '${macro.name}' exceeded its resolve deadline`, logger);
    }
    return answer;
  } catch (error) {
    // The resident `invoke` logs a guest throw or a failed host call itself; a refused admission (the host was busy)
    // is the one rejection it passes on unlogged, so it is logged here. Either way the macro has no value this turn.
    if (error instanceof DomainConflictError) {
      logPluginFailure(macro.slug, "host-busy", `macro '${macro.name}' was not admitted: ${errorMessage(error)}`, logger);
    }
    return null;
  }
}

/** Build the process-wide plugin-macro registry on the root's scoped `scheduleTimeout`. */
export function createPluginMacroRegistry(logger: Logger, scheduleTimeout: ScheduleOp): PluginMacroRegistry {
  /** installer → slug → that plugin's registered macros. Two levels because the READ is per-installer and the
   *  WRITE/UNREGISTER is per-plugin; one flat map would make either the linear scan. */
  const byInstaller = new Map<UserId, Map<string, readonly RegisteredMacro[]>>();

  const register = (req: {
    readonly installer: UserId;
    readonly pluginId: PluginId;
    readonly slug: string;
    readonly macros: readonly PluginMacroRegistration[];
    readonly invoke: PluginInvokeHandler;
  }): PluginRegistrationHandle => {
    // The per-plugin ceiling is enforced HERE (activation-fatal, like a tool-name collision): a plugin that
    // registers 500 macros is 500 guest invokes on every one of its installer's turns.
    if (req.macros.length > PLUGIN_MACROS_MAX) {
      throw new Error(`plugin macros: a plugin may register at most ${PLUGIN_MACROS_MAX} macros (got ${req.macros.length})`);
    }
    const entries: RegisteredMacro[] = req.macros.map((macro) => ({
      pluginId: req.pluginId,
      slug: req.slug,
      name: pluginMacroName(req.slug, macro.name),
      legacyName: pluginMacroLegacyName(req.slug, macro.name),
      description: macro.description,
      // The guest receives an EMPTY args object (the single-arg host→guest seam, arity-stable) and the turn's
      // scope: its chat, so `chat.current()` works inside a macro resolver exactly as it does inside a tool handler,
      // and its cascade depth, which a write the resolver makes stamps one deeper.
      resolve: async (scope, signal): Promise<string> => req.invoke(macro.handler, "{}", scope, signal),
    }));
    const forInstaller = byInstaller.get(req.installer) ?? new Map<string, readonly RegisteredMacro[]>();
    forInstaller.set(req.slug, entries);
    byInstaller.set(req.installer, forInstaller);
    return {
      // THE HANDLE UNREGISTERS ITS OWN REGISTRATION, NOT THE KEY. `entries` is this call's
      // freshly-built array, so the identity check answers "does the map still hold what I put there?" —
      // a handle kept from a superseded registration is inert. Without it, `unregister` deleted whatever
      // (installer, slug) currently mapped to, so a stale handle silently evicted the registration that
      // replaced it: the plugin stays ACTIVE in the activation registry while every one of its macros
      // renders as raw `{{…}}` bytes in that installer's prompts until a re-activation heals it. No caller
      // holds a stale handle today (`deactivate` re-reads the live handles; `activate`'s rollback only
      // unregisters its own failed attempt before any `registry.set`) — this is the local belt so that
      // staying true is not a property of every future caller's discipline.
      unregister: (): void => {
        const live = byInstaller.get(req.installer);
        if (live === undefined || live.get(req.slug) !== entries) {
          return;
        }
        live.delete(req.slug);
        if (live.size === 0) {
          byInstaller.delete(req.installer);
        }
      },
    };
  };

  const resolveForTurn = async (authorUserId: UserId, chatId: ChatId, automationDepth: number): Promise<readonly PluginMacroDefs[]> => {
    const forInstaller = byInstaller.get(authorUserId);
    if (forInstaller === undefined || forInstaller.size === 0) {
      return [];
    }
    const macros = [...forInstaller.values()].flat();
    if (macros.length === 0) {
      return [];
    }
    // A macro resolver READS; `canWrite:false` means an attempted room write inside one becomes the S4 ask (or
    // the flat refusal) it already is elsewhere, rather than a silent write from inside prompt assembly.
    const scope: PluginInvocationScope = { chat: { chatId, canWrite: false }, automationDepth };
    const cancelTimers: (() => void)[] = [];
    // The k-th of a plugin's n macros (from 1) is given up on at k/n of the deadline. Its runtime runs them in this
    // order, so a stalled one holds the rest only until its own share ends; time one leaves unused passes to the next.
    const shareOfDeadline = (k: number, n: number): Promise<null> =>
      new Promise<null>((resolve) => {
        cancelTimers.push(scheduleTimeout(() => resolve(null), (PLUGIN_MACRO_RESOLVE_DEADLINE_MS * k) / n));
      });
    const perPlugin = Map.groupBy(macros, (macro) => macro.pluginId);
    const deadlineOf = (macro: RegisteredMacro): Promise<null> => {
      const siblings = perPlugin.get(macro.pluginId) ?? [macro];
      return shareOfDeadline(siblings.indexOf(macro) + 1, siblings.length);
    };
    try {
      const values = await Promise.all(macros.map((macro) => resolveOne(macro, scope, deadlineOf(macro), logger)));
      const groups = new Map<PluginId, { defs: UserMacroDef[]; aliases: PluginMacroAlias[] }>();
      const groupOf = (pluginId: PluginId): { defs: UserMacroDef[]; aliases: PluginMacroAlias[] } => {
        const existing = groups.get(pluginId);
        if (existing !== undefined) {
          return existing;
        }
        const created = { defs: [], aliases: [] };
        groups.set(pluginId, created);
        return created;
      };
      for (const [index, macro] of macros.entries()) {
        groupOf(macro.pluginId).defs.push(toDef(macro.name, macro, values[index] ?? null));
      }
      for (const alias of legacyAliases(macros)) {
        const group = groupOf(alias.macro.pluginId);
        group.defs.push(toDef(alias.name, alias.macro, values[macros.indexOf(alias.macro)] ?? null));
        group.aliases.push({ name: alias.name, of: alias.macro.name });
      }
      return [...groups].map(([pluginId, { defs, aliases }]) => ({ pluginId, defs, aliases }));
    } finally {
      for (const cancelTimer of cancelTimers) {
        cancelTimer();
      }
    }
  };

  const listNames = (authorUserId: UserId): readonly PluginMacroNames[] => {
    const macros = [...(byInstaller.get(authorUserId)?.values() ?? [])].flat();
    const byPlugin = new Map<PluginId, { names: string[]; aliases: PluginMacroAlias[] }>();
    const groupOf = (pluginId: PluginId): { names: string[]; aliases: PluginMacroAlias[] } => {
      const existing = byPlugin.get(pluginId);
      if (existing !== undefined) {
        return existing;
      }
      const created = { names: [], aliases: [] };
      byPlugin.set(pluginId, created);
      return created;
    };
    for (const macro of macros) {
      groupOf(macro.pluginId).names.push(macro.name);
    }
    for (const alias of legacyAliases(macros)) {
      groupOf(alias.macro.pluginId).aliases.push({ name: alias.name, of: alias.macro.name });
    }
    return [...byPlugin].map(([pluginId, { names, aliases }]) => ({ pluginId, names, aliases }));
  };

  return { register, resolveForTurn, listNames };
}

/** One resolved macro as a kit `UserMacroDef`: no args, no inputs, and the guest's answer as the BODY —
 *  NEUTRALIZED first (D378: plugin-authored text entering a macro-execution plane goes
 *  through the house primitive at the write boundary, so a plugin can never emit `{{getglobalvar::…}}` and
 *  have the engine resolve it). `strict:false` matches every other authored macro. */
function toDef(name: string, macro: RegisteredMacro, value: string | null): UserMacroDef {
  return {
    name,
    description: macro.description,
    args: [],
    body: neutralizeMacros(value ?? ""),
    inputs: [],
    strict: false,
  };
}

/** The LEGACY-SPELLING fold: the extra defs that let prose written before the injective rename keep
 *  resolving. See {@link pluginMacroLegacyName} for why this exists at all (a macro reference is user-typed
 *  content in a persona note or scenario line, and no migration can reach it).
 *
 *  TWO GUARDS, and both are refusals rather than guesses:
 *    • UNIQUENESS — a legacy spelling claimed by TWO of this author's macros is the legacy mint's ambiguity itself
 *      (`foo-bar`/`baz` and `foo`/`bar_baz` both answered to `plugin_foo_bar_baz`). Resolving it would pick a
 *      winner the author never chose, so it resolves to nothing, exactly as it does today.
 *    • NO SHADOWING — a legacy spelling that equals some macro's LIVE name loses to the live name. The
 *      alias plane may never take a name the current mint hands out.
 *  An alias is a second NAME for the macro's one resolution, so it costs no second guest invoke, and the claims
 *  are known without running a guest: `listNames` reads the same set. */
export function legacyAliases<T extends Pick<RegisteredMacro, "name" | "legacyName">>(
  macros: readonly T[],
): readonly { readonly macro: T; readonly name: string }[] {
  const live = new Set(macros.map((macro) => macro.name));
  const claims = new Map<string, number>();
  for (const macro of macros) {
    if (macro.legacyName !== null) {
      claims.set(macro.legacyName, (claims.get(macro.legacyName) ?? 0) + 1);
    }
  }
  return macros.flatMap((macro) => {
    const legacy = macro.legacyName;
    if (legacy === null || claims.get(legacy) !== 1 || live.has(legacy)) {
      return [];
    }
    return [{ macro, name: legacy }];
  });
}
