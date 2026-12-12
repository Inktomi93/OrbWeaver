// plugin-copy — the consent vocabulary. ONE ordered, tsc-exhaustive translation of the wire capability
// axis into what a person is actually agreeing to, plus the lifecycle copy the list rows use.
//
// EXHAUSTIVENESS IS THE POINT, and it is enforced at COMPILE time: a capability with no sentence here makes
// `UncoveredCapability` a non-`never` type and the `Exhaustive<…>` alias below un-typable, so the grant
// screen can never render a checkbox whose consequence is unexplained. That is the enforcement tier for "a
// user must be able to see exactly what they are agreeing to" — the #24 security requirement — and it is the
// coupled site a future capability has to pass through.
//
// WHY AN ORDERED ARRAY AND NOT A `Record<PluginCapability, …>`, stated so nobody "simplifies" it back: the
// Record is the house shape and was written first, but ONE capability member (`global_vars`) is snake_case,
// and a snake_case Record KEY forces a `useNamingConvention` suppression. The row array reaches the identical compile-time guarantee with zero
// suppressions, and it carries a second property the Record could not: its order IS the render order, which
// `PLUGIN_CAPABILITIES` in `packages/contracts/src/plugin/manifest.ts` already declares ("Order is the confirm-dialog display order").
//
// The copy is deliberately NOT derived from the manifest's own comments: those are developer notes about
// which host function is gated. These are the reach a room owner is consenting to.
//
// `spends` marks the capabilities that can draw on the installer's model/image budget — including
// `search.query` when the active query embedding connection is hosted. Money is the one consequence
// a checkbox label must never bury, and the automation surface already names its spend arms the same way. The
// generation capabilities sit ADJACENT in `PLUGIN_CAPABILITIES`, and search stays beside the other library
// reads, so the badge carries its cost signal where a person scans for library access and asks
// "what can this cost me".
//
// A consequence line STATES ITS BOUND when the capability has one (`notify`'s minute, `storage.kv`'s key cap,
// `worldinfo.write`'s 64 entries, and the hourly floors on `net.fetch`, `net.fetch_asset`, `llm.quiet` and `search.query`). The
// key cap reads the contracts constant the server enforces. The other numbers are
// prose copies of server constants (`domain/plugin/substrate/rate-floor.ts`) and drift is a copy bug, not a
// security one — the belt is enforced server-side either way — but a bound a person cannot see is a bound
// they cannot weigh.
//
// `risk` marks every capability that WRITES (room or personal state, your library, the tools the app runs
// for you) or can send data out (the open internet, a frame's unclosed channels). Its pill ("Reaches
// further") is the alarm for that class. Reads, spend (which has its own "Costs money" mark) and a pure
// display pass such as `chat.transform` do not wear it.

import type { RoutableTask } from "@orb/contracts/inference";
import type { PluginBuiltAgainst, PluginCapability, PluginProviderView, PluginStatus, PluginView } from "@orb/contracts/plugin";
import { PLUGIN_KV_MAX_KEYS } from "@orb/contracts/plugin";
import { sentenceCase } from "@orb/kit/strings";
import type { Tone } from "@orb/ui/tokens";
import { ITEM_ENABLED_SETTING, itemSwitchName } from "#lib";

/** One capability as the consent screen speaks it. */
export interface CapabilityCopy {
  readonly id: PluginCapability;
  /** The plain-English permission, phrased as what the plugin gains. */
  readonly label: string;
  /** The consequence line under it — what the grant lets the plugin actually reach. */
  readonly consequence: string;
  /** SPEND class: using it draws on your model/image budget. */
  readonly spends?: true;
  /** RISK class: writes state or can send data out of the app — see the file header for the line this draws. */
  readonly risk?: true;
}

/** Every capability, in `PLUGIN_CAPABILITIES` order (the declared confirm-dialog display order). */
export const CAPABILITY_COPY_ROWS = [
  {
    id: "chat.read",
    label: "Read this room's messages",
    consequence: "Sees recent messages and the room's variables. Only in rooms you are already in.",
  },
  {
    id: "chat.variables.write",
    risk: true,
    label: "Change room variables",
    consequence: "Writes the counters and flags that rules and macros read. Only in rooms you host.",
  },
  {
    id: "chat.quick_reply",
    label: "Offer reply chips",
    consequence: "Puts suggested replies above the composer. Clicking one always sends as you.",
  },
  {
    id: "chat.transform",
    label: "Change your messages and how they look",
    consequence:
      "Can rewrite your message as you send it, before it is committed, in rooms you host; change how messages look on your screen; or add its own {{macro}} tokens. A plugin may use only some of these.",
  },
  {
    // #788 F12 — the read symmetry of `worldinfo.write` below. BENIGN band (neither spend nor risk): a read of
    // lore the room already renders, scoped to books attached to rooms the person is in — it reaches nothing
    // outside its own sandbox, unlike the write that adds durable room state.
    id: "worldinfo.read",
    label: "Read this room's world books",
    consequence: "Reads the world book entries attached to rooms you are in. The room's own lore, never another room's or another person's.",
  },
  {
    id: "worldinfo.write",
    risk: true,
    label: "Write world book entries",
    consequence: "Adds and updates entries in world books already attached to the room, up to 64 entries.",
  },
  {
    id: "global_vars",
    risk: true,
    label: "Use your global variables",
    consequence: "Reads and writes your personal global-variable namespace. Yours only, never another person's.",
  },
  {
    id: "storage.kv",
    label: "Keep its own private storage",
    consequence: `A key/value store only this plugin can see, up to ${PLUGIN_KV_MAX_KEYS} keys.`,
  },
  {
    // #788 seam-11 read half. BENIGN band (neither spend nor risk): reading back the bytes of a file in YOUR own
    // storage that the plugin already has an id for (e.g. an image it just made) — your library only, no paid
    // budget, and it never leaves the sandbox to the internet.
    id: "assets.read",
    label: "Read your saved images and files",
    consequence: "Reads back the contents of files in your own storage it has an id for. Yours only, never another person's.",
  },
  {
    // #788 F1 — the result is owner-scoped, but query embedding may use the installer's hosted provider, so it
    // is a `spends` row.
    id: "search.query",
    label: "Search your library",
    consequence: "Searches your own documents. Each query may go to your configured embedding provider and cost money, at most 120 queries an hour per plugin.",
    spends: true,
  },
  {
    id: "notify",
    label: "Send notifications",
    consequence: "Posts short notices to room participants, at most one a minute per room.",
  },
  {
    id: "ui.surface",
    label: "Show its own panels and controls",
    consequence:
      "Draws panels and controls the app renders itself, always inside a box labelled with the plugin's name. Only for you, and it can't fake the app's own screens.",
  },
  {
    // THE CONSENT LINE IS VERBATIM FROM THE OWNER-RULED DESIGN and is a CONSENT ARTIFACT, not copy to tune. It
    // names the #124 WebRTC/STUN class as a channel NO POLICY CLOSES, because that is the measured truth
    // (`@orb/kit/card-frame` residual R1: `webrtc 'block'` is unrecognized by Chromium, so it is not emitted).
    // Softening it — "runs in a secure sandbox", "isolated for your safety" — would make this the one row on the
    // screen that under-states its own risk. `risk: true` for the same reason: this is the only UI capability
    // that reaches past the plugin's own sandbox.
    //
    // It also names the GRANTED-DATA REACH (owner ruling on #106). Frames relay host calls to
    // `plugin.uiHostCall` with the same server-gated access a scripted surface has, so a frame can read whatever
    // else this plugin was granted and carry it out over that same unclosable channel. The line says both.
    id: "ui.frame",
    label: "Show its own screens in an isolated frame",
    consequence:
      "Runs its own interface code in an isolated frame. It can draw anything inside its box, use anything else this plugin is allowed to read, and send it out through browser channels no policy closes.",
    risk: true,
  },
  {
    id: "turn.trigger",
    label: "Ask for a reply on its own",
    consequence: "Makes a character reply without you typing. Runs on your model budget and counts against the room's automation limits.",
    spends: true,
  },
  {
    id: "imagery.generate",
    label: "Generate images",
    consequence: "Creates images on your image budget, under the same limits as an image rule.",
    spends: true,
  },
  {
    id: "llm.quiet",
    label: "Ask a model on its own",
    consequence:
      "Sends its own prompts to your model and reads the answer, on your model budget, at most 30 times an hour. It cannot post the result anywhere by itself.",
    spends: true,
  },
  {
    // U8 seam 15. NOT `spends`: it touches no paid model/image budget — only the box's own local indexing compute.
    id: "databank.ingest",
    risk: true,
    label: "Add documents to your Data Bank",
    consequence: "Saves text documents into your own Data Bank and indexes them for search. Your library only, never another person's.",
  },
  {
    // U8 seam 17 — the `databank.ingest` sibling, same consent grammar and the same not-`spends`
    // classification (a canon write into your own character library, no paid budget).
    id: "character.ingest",
    risk: true,
    label: "Add characters to your library",
    consequence: "Imports character cards into your own character library. Your library only, never another person's.",
  },
  {
    // U8 D148 — per-card plugin state: data saved ON your character cards, which travels with the card when you
    // export it, so the consequence names it. NOT `spends` (no paid budget — a local metadata write). The
    // consequence names the two walls a person should be able to see: it is namespaced to the plugin (never
    // another plugin's data) and inert (it does not change what the character says or does).
    id: "character.card_state",
    risk: true,
    label: "Store its own data on your characters",
    consequence:
      "Saves and reads its own private data on your character cards, its own data only, never another plugin's, and it never changes what the character says. That data leaves with the card when you export it.",
  },
  {
    id: "events.subscribe",
    label: "Watch for things happening",
    consequence: "Runs its code when messages are committed, lore activates, and so on. Only in rooms you are in.",
  },
  {
    // U8 §5a. BENIGN band (neither spend nor risk): the plane is private to YOUR plugins — it never reaches a
    // chat, another person, or the internet. It is what lets two of your plugins cooperate.
    id: "plugin_events",
    label: "Talk to your other plugins",
    consequence: "Sends and receives private signals among your own installed plugins. Never reaches a chat, another person, or the internet.",
  },
  {
    id: "tools.register",
    risk: true,
    label: "Add tools",
    consequence: "Registers tools a character or a rule can call. They run with your permissions, never more.",
  },
  {
    id: "net.fetch",
    label: "Reach the internet",
    risk: true,
    consequence: "Makes requests to the exact hosts its manifest lists, and nowhere else. At most 360 an hour per plugin.",
  },
  {
    // #798 — the remote-image-into-CAS arm. `risk`, on the `net.fetch` precedent (it reaches the open internet),
    // AND it writes durable personal state (an image into your library), so the consequence names both walls: the
    // same allowlisted hosts + its own hourly image-download limit, plus that the download lands
    // in your storage. NOT `spends` — it draws no paid model/image budget, only your own local storage.
    id: "net.fetch_asset",
    label: "Save images from the internet",
    risk: true,
    consequence:
      "Downloads images from the exact hosts its manifest lists into your own storage. At most 1200 an hour per plugin, separately from internet text requests. Your library only, never another person's.",
  },
] as const satisfies readonly CapabilityCopy[];

/**
 * THE COMPLETENESS PIN, carried by a real value rather than a dead type alias. It is the identity function,
 * but its declared type says "every `PluginCapability` is one of the ids the table above spells" — so the
 * day `PLUGIN_CAPABILITIES` gains a member with no row, `(c) => c` stops typechecking HERE and the grant
 * screen cannot ship an unexplained consent checkbox.
 */
const asExplainedCapability: (capability: PluginCapability) => (typeof CAPABILITY_COPY_ROWS)[number]["id"] = (capability) => capability;

/**
 * The copy for one capability. `undefined` is not the missing-row case — the pin above makes that a compile
 * error — it is the FORWARD-COMPAT case: a granted list read off the wire can name a capability a stale
 * client build does not know, and a consent surface must never invent a sentence for a permission it cannot
 * explain. Callers render nothing for a miss and say how many they could not name.
 */
export function capabilityCopy(capability: PluginCapability): CapabilityCopy | undefined {
  const id = asExplainedCapability(capability);
  return CAPABILITY_COPY_ROWS.find((row) => row.id === id);
}

/**
 * The one-line roll-up at the decision point (side-eye #650 P2-9). At the maximal ask (13 checked rows,
 * 2.63 screens of scroll in the CT-measured pane) a person scrolling to the Install button has forgotten
 * the top by the time they get there, and nothing at the button itself says what they are about to commit
 * to. This is the number that travels with the click: how many capabilities are checked, and how many of
 * THOSE reach past the sandbox (`risk`) or spend the installer's budget (`spends`) — the two axes a
 * checkbox count alone cannot say. Returns `null` for an empty grant (nothing to summarize) so the caller
 * can render nothing rather than a hollow "Granting 0 permissions."
 */
export function grantSummaryLine(granted: readonly PluginCapability[]): string | null {
  if (granted.length === 0) {
    return null;
  }
  const rows = granted.map((capability) => capabilityCopy(capability)).filter((row): row is CapabilityCopy => row !== undefined);
  const notable = rows.filter((row) => row.risk === true || row.spends === true).length;
  const permissions = rows.length === 1 ? "1 permission" : `${rows.length} permissions`;
  if (notable === 0) {
    return `Granting ${permissions}.`;
  }
  const notableWord = notable === 1 ? "1 of them reaches" : `${notable} of them reach`;
  const spendVerb = notable === 1 ? "spends" : "spend";
  return `Granting ${permissions}: ${notableWord} past the sandbox or ${spendVerb} your budget.`;
}

/** The approve button's label: "all" only when there is more than one permission to approve. */
export function approveLabel(pluginName: string, permissionCount: number): string {
  return `${permissionCount > 1 ? "Approve all" : "Approve"} for ${pluginName}`;
}

/** The plain sentence a plugin card shows in place of its raw error text; the raw text rides a Copy control. */
export const PLUGIN_ERROR_SENTENCE = "Something went wrong the last time it ran. Turn it off and on again, or check for an update.";
/** What the Copy control on that sentence copies, as the tail of its accessible name. */
export const PLUGIN_ERROR_COPY_SUBJECT = "the error details";

/** The note under a spend permission whose model role has nothing behind it yet. */
export const NO_IMAGE_MODEL_NOTE = "You have no image model set up yet. This plugin can't paint until you add one under Connections.";

/** The capabilities whose spend runs on a model role the person has to set up, and that role's routable task. A
 *  capability absent here either runs on a model the app always has or has no single role to name. */
export const SPEND_ROLE_TASKS = { "imagery.generate": "generateImage" } as const satisfies Partial<Record<PluginCapability, RoutableTask>>;
/** The capabilities {@link SPEND_ROLE_TASKS} names. */
export type SpendRoleCapability = keyof typeof SPEND_ROLE_TASKS;

/** The disclosure that holds a long host list: its count is what the person sees before opening it. */
export function hostsDisclosureLabel(count: number): string {
  return `Show all ${count} hosts`;
}

/** At or above this many hosts the list collapses behind {@link hostsDisclosureLabel}, so the decision button
 *  stays in view. */
export const HOSTS_COLLAPSE_AT = 5;

/** The mark on a consent row this update added. */
export const PLUGIN_ADDED_MARK = "New";
/** The mark on a provider row the update redefines: the owner saw an earlier definition under this id. The server records
 *  it apart from an added id, because the prior definition is gone once the update lands. */
export const PLUGIN_PROVIDER_CHANGED_MARK = "Changed";
/** Where a provider's prompts go, as a clause inside a sentence. A redefinition can move the fixed endpoint, which sends every prompt
 *  and the connection's key to the new host. */
export function providerEndpointNote(host: string): string {
  return `prompts go to ${host}`;
}
/** The name of what a plugin adds to the owner's connection choices, as every surface spells it: the card, the re-consent
 *  sentence and the update review. */
export const PLUGIN_PROVIDERS_NOUN = "model providers";
/** The events a manifest opts into, as every surface spells them. */
export const PLUGIN_AUTOMATION_EVENTS_PHRASE = "events that automations and other plugins cause";
/** The heading over the model providers a plugin adds to the owner's connection choices while it runs. */
export const PLUGIN_PROVIDERS_HEADING = `${sentenceCase(PLUGIN_PROVIDERS_NOUN)} it adds`;
/** What adding a provider means: a connection made on it sends that connection's prompts and key where it says. */
export const PLUGIN_PROVIDERS_CONSEQUENCE = "Each one appears as a choice when you add a connection. A connection you make on it sends its prompts there.";
/** The reach line for a manifest that opts its event handlers into automation-caused events. */
export const PLUGIN_AUTOMATION_EVENTS_LINE = `Its event handlers also receive ${PLUGIN_AUTOMATION_EVENTS_PHRASE}, not only what people do.`;

/** What a plugin can reach, as the server sends it on the row. A plugin reaches something when ANY of these is non-empty:
 *  a capability, a host, a model provider or the automation opt-in. Every consent surface judges "nothing" through
 *  {@link declaresReach}, so none can call a plugin with providers or automation events reach-free. */
export type DeclaredReach = Pick<PluginView, "declaredCapabilities" | "matchAutomationEvents"> & {
  readonly netHosts: PluginView["netHosts"] | undefined;
  /** The declared providers. A bundle read in the browser before install names them by id and label alone, so the endpoint host is optional. */
  readonly providers: readonly (Pick<PluginProviderView, "id" | "label"> & { readonly host?: string | null })[];
};

/** The part of a plugin's declared reach its owner has not answered for: what the server withholds while the plugin runs, and what
 *  approving gives it. Capabilities are judged against the grant; the rest is the delta the server recorded at the update. */
export interface UnansweredReachFacts {
  readonly capabilities: readonly PluginCapability[];
  readonly netHosts: readonly string[];
  /** Provider ids the update added. */
  readonly addedProviderIds: readonly string[];
  /** Provider ids the update redefined. */
  readonly changedProviderIds: readonly string[];
  readonly matchAutomationEvents: boolean;
}

/** What a pending plugin still asks for. Read from the SAME fields `reconsentPending` is judged against, so a notice built on it can
 *  never disagree with the flag that raised it. */
export function unansweredReach(plugin: ConsentAskFacts): UnansweredReachFacts {
  const changed = new Set<string>(plugin.widenedChangedProviderIds);
  return {
    capabilities: plugin.declaredCapabilities.filter((capability) => !plugin.grantedCapabilities.includes(capability)),
    netHosts: plugin.widenedNetHosts,
    addedProviderIds: plugin.widenedProviderIds.filter((id) => !changed.has(id)),
    changedProviderIds: plugin.widenedProviderIds.filter((id) => changed.has(id)),
    matchAutomationEvents: plugin.widenedMatchAutomationEvents,
  };
}

function declaresReach(reach: DeclaredReach): boolean {
  return reach.declaredCapabilities.length > 0 || (reach.netHosts ?? []).length > 0 || reach.providers.length > 0 || reach.matchAutomationEvents;
}

/** The line a plugin that declares no capability is shown: "nothing at all" only when it reaches nothing else either. */
export function noCapabilitiesLine(reach: DeclaredReach): string {
  return declaresReach(reach) ? PLUGIN_NO_PERMISSIONS_LINE : PLUGIN_NO_REACH_LINE;
}

/** A plugin that declares no capability, host, provider or automation opt-in. */
export const PLUGIN_NO_REACH_LINE = "This plugin asks for no permissions at all. It can run its own code and nothing else.";
/** A plugin that declares no capability but still reaches something: the list below it holds the rest. */
export const PLUGIN_NO_PERMISSIONS_LINE = "This plugin asks for no permissions. What else it reaches is listed below.";

/**
 * The lifecycle status as a row's state line — never the raw wire word. `reconsentPending` (#650 P1-1) is
 * consulted for the `disabled` arm ONLY: it distinguishes "the owner turned this off" from "the system
 * refused it on the owner's behalf" — a widening upgrade that landed the row `disabled` reads identically to
 * the owner's own toggle-off otherwise, and the surface would be presenting the system's refusal as the
 * person's decision. `warning` rather than `neutral` because it names an OPEN question ("this still needs
 * you"), not a settled state — the row below carries the actual re-consent notice + action. A plugin that was
 * never approved is a first ask, not a refusal, and wears the quiet {@link NEEDS_APPROVAL_LABEL} instead.
 *
 * `reconsentPending` also feeds the ENABLED arm. The Enabled switch stays live beside an open notice, and the server then
 * starts the plugin with the unanswered reach withheld (a capability nobody granted, a host, a provider or the automation
 * opt-in), so "On" alone would say it runs whole. The badge names the kinds that wait ({@link waitingForApproval}). The grant is only
 * editable through the notice, so the label does NOT point at a "tick something below" affordance that does not exist. `warning` on
 * the same rule as the disabled arm: an open question, not a settled success.
 */
export function statusCopy(plugin: ConsentAskFacts & { readonly status: PluginStatus; readonly reconsentPending: boolean }): {
  readonly label: string;
  readonly tone: Extract<Tone, "success" | "warning" | "neutral" | "destructive">;
} {
  if (plugin.status === "enabled") {
    return plugin.reconsentPending
      ? { label: `On: ${waitingForApproval(unansweredReach(plugin))}`, tone: "warning" }
      : { label: PLUGIN_ON_STATUS_LABEL, tone: "success" };
  }
  if (plugin.status === "errored") {
    return { label: "Stopped after an error", tone: "destructive" };
  }
  if (!plugin.reconsentPending) {
    return { label: "Off", tone: "neutral" };
  }
  return consentAskKind(plugin) === "first"
    ? { label: NEEDS_APPROVAL_LABEL, tone: "neutral" }
    : { label: "Off: asked for more than you allowed", tone: "warning" };
}

/** The settled state of an enabled plugin with a grant. A row leaves it unpainted, because the Enabled switch already says it. */
export const PLUGIN_ON_STATUS_LABEL = "On";

// An enabled plugin that still has reach waiting on its owner's approval runs without that reach; this names the kinds that wait.
function waitingForApproval(unanswered: UnansweredReachFacts): string {
  const added = unanswered.addedProviderIds.length + unanswered.changedProviderIds.length;
  const kinds = [
    ...(unanswered.capabilities.length === 0 ? [] : [countOf(unanswered.capabilities.length, "permission")]),
    ...(unanswered.netHosts.length === 0 ? [] : [countOf(unanswered.netHosts.length, "host")]),
    ...(added === 0 ? [] : [added === 1 ? "1 model provider" : `${added} ${PLUGIN_PROVIDERS_NOUN}`]),
    ...(unanswered.matchAutomationEvents ? [PLUGIN_AUTOMATION_EVENTS_PHRASE] : []),
  ];
  return kinds.length === 0 ? "waiting for your approval" : `waiting for your approval of ${joinedWithAnd(kinds)}`;
}

function countOf(count: number, noun: string): string {
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

/** The quiet state a plugin waiting on its owner's first approval wears, on the Plugins screen and in the
 *  Plugin pages list alike. */
export const NEEDS_APPROVAL_LABEL = "Needs approval";

/** The projected fields that tell a first ask from an update's, and what each still asks for. */
type ConsentAskFacts = Pick<DeclaredReach, "declaredCapabilities"> &
  Pick<PluginView, "grantedCapabilities" | "widenedNetHosts" | "widenedProviderIds" | "widenedChangedProviderIds" | "widenedMatchAutomationEvents">;

/** Which ask a pending plugin is making. Both a never-approved install (the seeded examples, a distributed
 *  copy) and an update that widened reach raise `reconsentPending`. A held grant, or a reach delta recorded by
 *  an update, makes it an update; a first ask has neither. */
export function consentAskKind(plugin: ConsentAskFacts): "first" | "update" {
  const reachDelta = plugin.widenedNetHosts.length > 0 || plugin.widenedProviderIds.length > 0 || plugin.widenedMatchAutomationEvents;
  return plugin.grantedCapabilities.length === 0 && !reachDelta ? "first" : "update";
}

/** The headline of a never-approved plugin's ask. A first ask is pending with nothing granted and no widened reach, and the server
 *  raises "pending" only for an ungranted capability or a widened reach (`refusalAfterGrant` in
 *  `packages/server/src/domain/plugin/verbs/set-grant.ts`), so `askedCount` is at least 1. */
export function firstConsentLine(pluginName: string, askedCount: number, running: boolean): string {
  const permissions = countOf(askedCount, "permission");
  return running
    ? `${pluginName} is on, but it can't use ${permissions} until you approve.`
    : `${pluginName} needs your OK for ${permissions} before it can run.`;
}

/** The re-consent notice's accessible name: it asks for what the plugin wants beyond the grant. */
export function reConsentNoticeLabel(pluginName: string): string {
  return `What ${pluginName} asks for beyond what you've allowed`;
}

/** What the notice's two buttons do, stated once under its headline. The headline says why the ask is open and whether the plugin
 *  runs; this line says only what each press does. */
export function reConsentBody(running: boolean): string {
  return running ? "Approve to allow what it asks for, or remove the plugin." : "Approve to turn it on, or remove the plugin.";
}
/** The headline's claim that the plugin is off. The notice makes it only while the plugin is off. */
export const RE_CONSENT_OFF_CLAIM = "so it stayed off";

/**
 * The headline of the widened-reach notice. The server lands a REACH-WIDENING upgrade `disabled`
 * (`domain/plugin/verbs/upgrade.ts` — a newly-declared capability OR a `netHosts` entry, provider or automation
 * opt-in the prior manifest never carried), and this is the sentence that tells a person WHY the plugin stopped.
 *
 * BOTH COUNTS ARE NOW EXACT. The capability delta was always computable client-side from the two projected
 * grant fields; the host delta was not — the server compares against the PRIOR manifest, which the same
 * upgrade overwrites — so this line used to fall back to a bare "changed what this plugin can reach" rather
 * than invent a number. `PluginView.widenedNetHosts` (#659) is that number, recorded server-side at the one
 * moment it existed, and naming it is the whole point of the row: "it can now ALSO reach one new host" is
 * the decision a person can actually make, where "re-read these eight hostnames" is not.
 *
 * The bare arm survives for the one state that can still reach it: a re-consent whose delta was recorded
 * before this field existed. It says what is true and no more, and the full list is right below.
 *
 * `running` is the plugin's own state. The Enabled switch stays live beside the notice, and the server starts a plugin
 * with the unanswered reach withheld (`domain/plugin/verbs/set-enabled.ts`), so an enabled plugin is told it runs without
 * what is asked, never that it stayed off.
 */
export function reConsentLine(pluginName: string, unanswered: UnansweredReachFacts, running: boolean): string {
  const providers = (count: number): string => (count === 1 ? "a model provider" : `${count} ${PLUGIN_PROVIDERS_NOUN}`);
  const clauses = [
    ...(unanswered.capabilities.length === 0
      ? []
      : [`asked for ${unanswered.capabilities.length === 1 ? "a permission" : `${unanswered.capabilities.length} permissions`} you hadn't allowed`]),
    ...(unanswered.netHosts.length === 0
      ? []
      : [unanswered.netHosts.length === 1 ? "added a new host it can reach" : `added ${unanswered.netHosts.length} new hosts it can reach`]),
    ...(unanswered.addedProviderIds.length === 0 ? [] : [`added ${providers(unanswered.addedProviderIds.length)}`]),
    ...(unanswered.changedProviderIds.length === 0 ? [] : [`changed ${providers(unanswered.changedProviderIds.length)}`]),
    ...(unanswered.matchAutomationEvents ? [`now receives ${PLUGIN_AUTOMATION_EVENTS_PHRASE}`] : []),
  ];
  const asked =
    unanswered.capabilities.length +
    unanswered.netHosts.length +
    unanswered.addedProviderIds.length +
    unanswered.changedProviderIds.length +
    (unanswered.matchAutomationEvents ? 1 : 0);
  // "An update", not "this update": the reach can be one an earlier update left unanswered.
  const cause = clauses.length === 0 ? "An update changed what this plugin can reach" : `An update ${joinedWithAnd(clauses)}`;
  if (running) {
    return `${cause}. ${pluginName} is on and runs without ${asked === 1 ? "it" : "them"} until you approve.`;
  }
  return `${cause}, ${RE_CONSENT_OFF_CLAIM}. Check what it wants below.`;
}

// "a", "a and b", "a, b and c".
function joinedWithAnd(items: readonly string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}

/** U8 2b — the auto update-check vocabulary, ONE home so the row and its CT read the same words. It spans every
 *  update source (`PluginView.updateSource`): a remembered bundle URL, a remembered Git
 *  repository, or the copy Orbweaver ships for a seeded example. A hand-uploaded plugin has none and never
 *  shows these. `CHECK_FOR_UPDATES_LABEL` triggers the check; the verdicts map 1:1 to `PluginUpdateCheck`
 *  (a showcase row can only reach `unreachable` by dropping out of the batch — nothing was fetched for it). */
export const CHECK_FOR_UPDATES_LABEL = "Check for updates";
/** The row's check press, named for the plugin it checks. */
export function pluginCheckForUpdatesLabel(pluginName: string): string {
  return `Check ${pluginName} for updates`;
}
/** The settled `up-to-date` line. */
export const UPDATE_UP_TO_DATE_LINE = "Up to date: this is the latest version from its source.";
/** The settled `unreachable` line — leak-free by design (the server never says WHY, so neither do we). */
export const UPDATE_UNREACHABLE_LINE = "Couldn't reach its source to check for updates.";
/** The one-click affordance's label — names the version to move to, so the act is legible before the click. */
export function updateAvailableLabel(newVersion: string): string {
  return `Update to ${newVersion}`;
}

const SOURCE_IDENTITY_ABBREVIATION_LENGTH = 12;

// The stable short commit spelling used by update copy and accessible names.
function abbreviateSourceCommit(sourceCommit: string): string {
  return sourceCommit.slice(0, SOURCE_IDENTITY_ABBREVIATION_LENGTH);
}

export function updateCommitAvailableLabel(sourceCommit: string): string {
  return `Update from commit ${abbreviateSourceCommit(sourceCommit)}`;
}

/** What a stored URL or Git update changes, as the review before it applies reads it: the reach the new manifest
 *  widens beyond the owner's consent, the refusal from an earlier update that still stands, and whether it ships a
 *  browser script. `providers` is the next version's own label list, the same `{ id, label }` rows the consent card
 *  reads off the row. Structural, so a reshaped preview fails `tsc` at the one call site. */
export interface StoredUpdateChange {
  readonly widening: {
    readonly capabilities: readonly PluginCapability[];
    readonly netHosts: readonly string[];
    readonly providerIds: readonly string[];
    /** The part of `providerIds` that redefines a provider the plugin already had. */
    readonly changedProviderIds: readonly string[];
    readonly matchAutomationEvents: boolean;
  };
  readonly standing: {
    readonly netHosts: readonly string[];
    readonly providerIds: readonly string[];
    readonly matchAutomationEvents: boolean;
  };
  readonly providers: readonly { readonly id: string; readonly label: string; readonly host: string | null }[];
  readonly shipsUiScript: { readonly before: boolean; readonly after: boolean };
}

// A provider named as the consent card names it; an id the manifest carries no row for reads as itself.
function providerLabels(providers: StoredUpdateChange["providers"], ids: readonly string[]): string[] {
  return ids.map((id) => providers.find((provider) => provider.id === id)?.label ?? id);
}

// A redefined provider also says where its prompts go: a redefinition can move the endpoint, and the owner reads the host before approving.
function changedProviderNames(providers: StoredUpdateChange["providers"], ids: readonly string[]): string[] {
  return ids.map((id) => {
    const provider = providers.find((candidate) => candidate.id === id);
    if (provider === undefined) {
      return id;
    }
    return provider.host === null ? provider.label : `${provider.label} (${providerEndpointNote(provider.host)})`;
  });
}

/** The review's heading: the version it moves to, or a new commit of the same version. */
export function storedUpdateHeading(fromVersion: string, toVersion: string): string {
  return fromVersion === toVersion ? `A new commit of version ${toVersion}` : `Version ${fromVersion} to ${toVersion}`;
}

/** What an earlier update added that the owner has not approved, named by kind. */
export interface StoredUpdateStanding {
  readonly netHosts: readonly string[];
  /** Provider labels, as the consent card names them. */
  readonly providers: readonly string[];
  readonly automationEvents: boolean;
}

/** The standing refusal as the review states it: what is still unapproved, whether the plugin is off or runs without it once this update
 *  applies, and where to approve it. The server turns a plugin back on only when the update widens nothing, so `staysOn` is that fact. */
export function storedUpdateStandingLine({ netHosts, providers, automationEvents }: StoredUpdateStanding, staysOn: boolean): string {
  const parts = [
    ...(netHosts.length === 0 ? [] : [`${netHosts.length === 1 ? "the host" : "the hosts"} ${joinedWithAnd(netHosts)}`]),
    ...(providers.length === 0 ? [] : [`${providers.length === 1 ? "the model provider" : `the ${PLUGIN_PROVIDERS_NOUN}`} ${joinedWithAnd(providers)}`]),
    ...(automationEvents ? [PLUGIN_AUTOMATION_EVENTS_PHRASE] : []),
  ];
  const added = `what an earlier update added: ${joinedWithAnd(parts)}`;
  return staysOn
    ? `The plugin stays on after this update and runs without ${added}. Approve it in the notice above.`
    : `The plugin stays off after this update until you approve ${added}. Approve it in the notice above.`;
}

// A permission label read inside a sentence, where its capital would be mid-sentence.
function inSentence(label: string): string {
  return `${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}

/** What the review says: the standing refusal that will keep the plugin off (it leads, because it decides whether Apply turns anything on),
 *  then one line per change the owner should weigh before applying. No standing line and no change reads as {@link STORED_UPDATE_NOTHING_NEW}. */
export interface StoredUpdateLines {
  readonly standing: string | null;
  readonly changes: readonly string[];
}

/** `running` is whether the plugin is on now. An update that widens nothing leaves a running plugin on and one that widens turns it off, the
 *  judgment `reactivate` makes in `packages/server/src/domain/plugin/verbs/upgrade.ts`. */
export function storedUpdateChangeLines({ widening, standing, providers, shipsUiScript }: StoredUpdateChange, running: boolean): StoredUpdateLines {
  const changes: string[] = [];
  if (widening.capabilities.length > 0) {
    const named = widening.capabilities.map((capability) => inSentence(capabilityCopy(capability)?.label ?? capability));
    changes.push(`Asks for permissions you haven't allowed: ${named.join(", ")}.`);
  }
  if (widening.netHosts.length > 0) {
    changes.push(`Can reach new hosts: ${widening.netHosts.join(", ")}.`);
  }
  const changedIds = new Set<string>(widening.changedProviderIds);
  const addedProviderIds = widening.providerIds.filter((id) => !changedIds.has(id));
  const changedProviderIds = widening.providerIds.filter((id) => changedIds.has(id));
  if (addedProviderIds.length > 0) {
    changes.push(`Adds ${PLUGIN_PROVIDERS_NOUN}: ${providerLabels(providers, addedProviderIds).join(", ")}.`);
  }
  if (changedProviderIds.length > 0) {
    changes.push(`Changes ${PLUGIN_PROVIDERS_NOUN}: ${changedProviderNames(providers, changedProviderIds).join(", ")}.`);
  }
  if (widening.matchAutomationEvents) {
    changes.push(`Also receives ${PLUGIN_AUTOMATION_EVENTS_PHRASE}.`);
  }
  if (shipsUiScript.after !== shipsUiScript.before) {
    changes.push(shipsUiScript.after ? "Adds a script that runs in your browser." : "Drops its browser script.");
  }
  const unanswered = {
    netHosts: standing.netHosts,
    providers: providerLabels(providers, standing.providerIds),
    automationEvents: standing.matchAutomationEvents,
  };
  const stands = unanswered.netHosts.length > 0 || unanswered.providers.length > 0 || unanswered.automationEvents;
  const widens = widening.capabilities.length > 0 || widening.netHosts.length > 0 || widening.providerIds.length > 0 || widening.matchAutomationEvents;
  return { standing: stands ? storedUpdateStandingLine(unanswered, running && !widens) : null, changes };
}

export const STORED_UPDATE_NOTHING_NEW = "It asks for nothing beyond what you allowed.";

/** The update review's group name: it names the review, never its Apply press. */
export function pluginUpdateReviewLabel(pluginName: string): string {
  return `Update review for ${pluginName}`;
}

/** The toast an upgrade raises when reach is left for the owner's approval: the plugin stayed off, or it runs on and the reach that waits is named.
 *  A running plugin gets here only because this update widened nothing while an earlier refusal stands, so the toast never calls that reach new. */
export function upgradeNeedsApprovalNotice(pluginName: string, plugin: ConsentAskFacts & { readonly status: PluginStatus }): string {
  return plugin.status === "enabled"
    ? `${pluginName} is on, ${waitingForApproval(unansweredReach(plugin))}. Check below.`
    : `${pluginName} stayed off until you approve what it asks for. Check below.`;
}

/** The review's confirm press, and its name once a plugin disambiguates it. */
export const APPLY_UPDATE_LABEL = "Apply update";
export function pluginApplyUpdateLabel(pluginName: string): string {
  return `Apply the update to ${pluginName}`;
}

/** The review's dismiss press: nothing is fetched or written by leaving it. */
export const UPDATE_REVIEW_DISMISS_LABEL = "Not now";

/** The row menu's share door: the owner's own bundle zip, to pass on through any install source. */
export const DOWNLOAD_PLUGIN_BUNDLE_LABEL = "Download bundle";

/** The one canonical explanation of what removing a plugin does — the row's overflow menu and the
 *  re-consent notice's escape action (P1-3) both trigger the SAME irreversible act, so they read the SAME
 *  sentence rather than two hand-written paraphrases drifting apart. */
export const REMOVE_PLUGIN_DESCRIPTION =
  "This deletes the plugin, its private storage and anything it registered. It can't be undone. You'd install it again from its bundle.";

/** `builtAgainst` as a provenance line — display/warn only, never an install gate (the manifest's own rule). */
export function builtAgainstLine(builtAgainst: PluginBuiltAgainst | null): string | null {
  return builtAgainst === null ? null : `Built against Orbweaver ${builtAgainst.engineVersion}`;
}

/** The notice a hidden chat panel leaves behind: what happened, how to reverse it now, where to reverse it later. */
export function chatPanelHiddenTitle(pluginName: string): string {
  return `${pluginName} hidden from chat`;
}

export const CHAT_PANEL_HIDDEN_HINT = "Turn it back on from its row in Settings, Plugins.";
export const CHAT_PANEL_UNDO_LABEL = "Undo";
export const CHAT_PANEL_HIDE_LABEL = "Hide";
/** The plugin's enable switch: one stable name for the plugin, `Enabled: <plugin>`, with `aria-checked` carrying the state.
 *  A static ACTION name ("Turn X on") told a screen reader, and a driving instrument that toggled a live plugin off, that
 *  an enabled plugin was off. A stable ITEM name states no state, so it cannot contradict `aria-checked`. */
export function enablePluginLabel(pluginName: string): string {
  return itemSwitchName(ITEM_ENABLED_SETTING, pluginName);
}

/** The Plugins pane's switch for one plugin's chat panels: `Show in chat: <plugin>`, one stable name per plugin so a list
 *  of them reads as a list, with `aria-checked` carrying the state. */
export function showInChatSwitchName(pluginName: string): string {
  return itemSwitchName("Show in chat", pluginName);
}

/** The Hidden-from-chat button that brings one plugin's panels back: an action, so it keeps its action phrasing. */
export function showInChatLabel(pluginName: string): string {
  return `Show the ${pluginName} panel in chat`;
}

/** The settled install's management disclosure. */
export const PLUGIN_DETAILS_LABEL = "Plugin details";

/** The per-install management disclosure's disambiguated accessible name. */
export function pluginDetailsLabel(pluginName: string): string {
  return `${PLUGIN_DETAILS_LABEL}: ${pluginName}`;
}

/** The plugin card's group name: one card per installed plugin. */
export function pluginCardLabel(pluginName: string): string {
  return `${pluginName} plugin`;
}

/** The card's permissions disclosure, and its name once a plugin disambiguates it. */
export const PLUGIN_PERMISSIONS_HEADING = "What it's allowed to do";
export function pluginPermissionsLabel(pluginName: string): string {
  return `${PLUGIN_PERMISSIONS_HEADING}: ${pluginName}`;
}

/** The update press's accessible name, by what the update moves to. */
export function pluginUpdateToLabel(pluginName: string, newVersion: string): string {
  return `Update ${pluginName} to ${newVersion}`;
}
export function pluginUpdateFromCommitLabel(pluginName: string, sourceCommit: string): string {
  return `Update ${pluginName} from commit ${abbreviateSourceCommit(sourceCommit)}`;
}

/** The install card's heading over a previewed bundle: the plugin and the version being reviewed. */
export function pluginInstallReviewTitle(name: string, version: string): string {
  return `Review ${name} ${version}`;
}

/** The install card's confirm press. */
export const PLUGIN_INSTALL_NAME = "Install";

/** The distribute section's publish press. */
export const PLUGIN_DISTRIBUTE_ACTION_NAME = "Distribute to everyone";

/** A published plugin's list line: which admin gave it out and when it first went out to everyone. */
export function pluginPublishedLine(handle: string, when: string): string {
  return `published by ${handle} ${when}`;
}

/** Every failed URL preview reads this one fixed line, so the reason never becomes an SSRF oracle. */
export const URL_FETCH_FAILED = "Couldn't fetch a plugin from that URL. It may be unreachable, refused, or not a plugin bundle.";

/** Every failed Git preview reads this one fixed line. */
export const GIT_FETCH_FAILED = "Couldn't read a plugin from that repository. It may be unreachable, refused, or not a plugin.";
