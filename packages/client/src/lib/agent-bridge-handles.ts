// Composition-owned handles injected into the dev-only agent bridge. Kept separate from the install door
// so the exhaustive bridge inventory can remain readable without pushing agent-bridge.ts past the client cap.

import type { BuddyTraceRead } from "@orb/contracts/buddy";
import type { RpgRuleset } from "@orb/contracts/rpg";
import type { ChatId } from "@orb/kit/ids";
import type { CssMergeTraceSnapshot } from "@orb/ui/lib";
import type { QueryStatus } from "@tanstack/react-query";
import type { OrbAutomationFiresFilter, OrbPluginLogReader, OrbPluginUiReader } from "./agent-plugin-bridge.ts";

export interface QuerySummary {
  readonly key: unknown;
  readonly status: QueryStatus;
  readonly fetch: string;
  readonly stale: boolean;
  readonly updatedAt: number;
}

export interface ShellSnapshot {
  readonly section: string | null;
  /** One row per rendered `.shell-panel`. `available` is the ACTIVE SECTION'S declaration for that pane
   *  (`data-panel-available`, `panel-chrome.tsx`) — `true`/`false` when the shell published it, `null`
   *  when the attribute is absent, which is a BROKEN publish and not "unavailable" (design-audit refuses
   *  a run on it rather than reading it as a fact — #1122). */
  readonly panels: ReadonlyArray<{ side: string | null; mode: string | null; available: boolean | null }>;
  readonly chatOpen: boolean;
}

/** Loud outcome of a `__orb.nav.*` action — never a silent no-op. */
export type NavResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface OrbNavCapabilities {
  readonly sections: readonly string[];
  readonly corpusModes: readonly string[];
  readonly modalSlots: readonly string[];
  readonly configGroups: readonly string[];
  readonly contextTabs: readonly string[];
  readonly contextTabNames: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly contextTabsPublished: boolean;
  readonly chatPositions: readonly string[];
}

export interface OrbSeedHandle {
  readonly game: (args: { ruleset: RpgRuleset }) => Promise<{ readonly chatId: ChatId }>;
  readonly richGame: (ruleset?: RpgRuleset) => Promise<{ readonly chatId: ChatId }>;
}

interface OrbRpgSnapshot {
  readonly chatId: ChatId | null;
  readonly game: unknown;
  readonly tracker: unknown;
  readonly journal: readonly unknown[];
  readonly turnToolCalls: readonly unknown[];
}

export type OrbRpgReader = () => Promise<OrbRpgSnapshot>;

export interface OrbCssHandle {
  readonly read: () => CssMergeTraceSnapshot;
  readonly reset: () => void;
}

/** Loud outcome of a `__orb.buddy(...)` read — a refusal names its reason, never a throw. */
export type OrbBuddyTraceResult = { readonly ok: true; readonly trace: BuddyTraceRead } | { readonly ok: false; readonly reason: string };

/** One build's trace through the OWNER-only production read: its loop steps, its workbench commands and refusals, and
 *  each step's provider request and reply (4442/4443). A build with the wire capture off answers every request arm
 *  `not-captured`, which is the honest absence and not an empty request. The id arrives from page JavaScript, so it is
 *  `unknown` here and is parsed where the read is built: a wrong-branded, malformed or non-string id refuses with a
 *  sentence instead of reaching the transport. */
export type OrbBuddyTraceReader = (workloadId: unknown, limit?: number) => Promise<OrbBuddyTraceResult>;

export interface OrbAgentHandles {
  readonly nav: OrbNavHandle;
  readonly seed: OrbSeedHandle;
  readonly rpg: OrbRpgReader;
  readonly pluginLog: OrbPluginLogReader;
  readonly pluginUi: OrbPluginUiReader;
  readonly automationFires: (filter?: OrbAutomationFiresFilter) => Promise<unknown>;
  readonly buddy: OrbBuddyTraceReader;
  readonly css: OrbCssHandle;
  readonly durableLocalUserId: () => string | null;
}

/** Dev-only SPA-navigation bridge. The composition tier builds this handle from production state actions. */
export interface OrbNavHandle {
  readonly capabilities: () => OrbNavCapabilities;
  readonly section: (id: string) => NavResult;
  /** Land on Corpus in one mode (D271) — the section and the mode in one call, through the switch's own action. */
  readonly corpusMode: (mode: string) => NavResult;
  readonly openModal: (slot: string) => NavResult;
  /** Land the Config workspace on a group, optionally its section, optionally one setting LEAF — the same
   *  three-part address `openConfigTo(group, sub?, setting?)` and the `/config?to=g.s.l` link grammar
   *  carry. A leaf without its section is REFUSED, never silently widened to the section above it. */
  readonly openConfig: (group: string, sub?: string, setting?: string) => NavResult;
  readonly contextTab: (name: string) => Promise<NavResult>;
  readonly openChat: (idOrTitleOrPosition: string) => Promise<NavResult>;
  readonly openCharacter: (idOrName: string) => Promise<NavResult>;
  readonly closeModal: () => NavResult;
  /** Write one side panel's mode ("list" | "context", "docked" | "collapsed") through the SAME regime-routed
   *  channel the topbar's own toggle writes, then verify the panel's RENDERED mode actually landed there
   *  before reporting `ok:true` — a store write that lands in a channel the current regime does not read is
   *  a silent no-op, and a section with no such pane can never resolve `docked` at all. */
  readonly panel: (name: string, mode: string) => Promise<NavResult>;
}
