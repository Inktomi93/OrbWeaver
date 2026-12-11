// The procedures the production shell, its sections and an open room send past Home's captures, for specs that serve them
// from a corpus root's internal caller.
import type { TrpcProcedurePath } from "./route-trpc.ts";

/** The reads behind the settings viewer projection every settings gate runs on: the role, and the buddy's hatch (D362). */
export const SETTINGS_VIEWER_PROCEDURES = ["sessions.me", "buddy.status"] as const satisfies readonly TrpcProcedurePath[];

/** Every procedure a section, its context pane, the palette or the You sheet sends past Home's captures. */
export const SECTION_PROCEDURES = [
  ...SETTINGS_VIEWER_PROCEDURES,
  "buddy.hatchModels",
  "notifications.markAllRead",
  "chat.listChats",
  "chat.countChats",
  "character.list",
  "character.count",
  "character.get",
  "discovery.characterSummary",
  "tag.listPendingSuggestions",
  "regex.listForCharacter",
  "rosterPreset.list",
  "discovery.home",
  "discovery.characterFacets",
  "discovery.browseCharacters",
  "discovery.visualArchetypes",
  "discovery.forgottenGems",
  "discovery.archetypes",
  "discovery.catalog",
  "discovery.unusedCharacters",
  "discovery.themeDrift",
  "discovery.topKeywords",
  "discovery.modelRouting",
  "workloads.list",
  "connection.list",
  "connection.listBindings",
  "connection.resolveChatCapability",
  "plugin.list",
  "plugin.listSurfaces",
  "plugin.listMacros",
  "databank.listGlobal",
  "databank.list",
  "worldInfo.listBooks",
  "preset.list",
  "preset.get",
  "preset.resolveEffective",
  "refinery.listSessions",
  "settings.getUserSettings",
  "settings.getAppSettingsWithOverrides",
  "settings.listGlobalSettings",
  "settings.listThemes",
  "settings.getTheme",
  "regex.countScripts",
  "regex.listScripts",
  "regex.listUnattached",
  "worldInfo.countBooks",
  "wordLists.list",
  "stats.freshness",
  "stats.byModel",
  "stats.embeddingCalls",
  "stats.leaderboard",
  "stats.wrapped",
  "stats.latency",
  "stats.timeseries",
  "stats.overview",
  "stats.momentum",
  "stats.personaUsage",
  "stats.character",
  "tag.listTagsWithUsage",
] as const satisfies readonly TrpcProcedurePath[];

/** Every procedure an open room sends past the section set, its own row included so a room the test changed reads live. */
export const ROOM_PROCEDURES = [
  "chat.getChat",
  "chat.getRuntimeVariables",
  "chat.checkSendAvailability",
  "chat.getRoomInput",
  "chat.listMessages",
  "chat.listReactions",
  "chat.previewContextFit",
  "automation.listChatActivity",
  "automation.listRules",
  "persona.listConnectedToCharacter",
  "regex.listDisplayScripts",
  "plugin.listDisplayTransforms",
] as const satisfies readonly TrpcProcedurePath[];

/** What the shell asks for on mount beyond the section set (the persona gate, the room header, the palette and the notice
 *  band), each answered by the same root, never by a capture. */
export const SHELL_MOUNT_PROCEDURES = [
  "tag.listTagFilterVocabulary",
  "persona.list",
  "chat.getChat",
  "chat.reapTemporaryChats",
  "rosterPreset.count",
  "databank.bankHealth",
  "notifications.list",
  "plugin.listCommands",
  "automation.listRulePresets",
] as const satisfies readonly TrpcProcedurePath[];
