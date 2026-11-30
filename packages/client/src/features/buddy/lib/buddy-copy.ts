// The words of the Den and the Workshop (D362, D364), in a module with only type imports so a spec reads the same names it renders.

import type { BuddyFood, BuddyMemoryKind } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import type { BuddyDenRoom } from "@orb/contracts/settings";
import type { DenSessionView } from "#state";

export const DEN_SECTION_LABEL = "Den";
/** What every rail name that says a state starts with: the label, then the state. The bare label is the idle name. */
export const DEN_RAIL_STATE_PREFIX = `${DEN_SECTION_LABEL}: `;
/** The Den rail entry's name for each thing the buddy can be doing. Each starts with the label, which is the visible text on a phone.
 *  While changes wait for approval the name is `denRailWaitingName`, which carries their count. */
export const DEN_RAIL_NAMES = {
  idle: DEN_SECTION_LABEL,
  working: `${DEN_RAIL_STATE_PREFIX}familiar working`,
  asking: `${DEN_RAIL_STATE_PREFIX}familiar has a question`,
  asleep: `${DEN_RAIL_STATE_PREFIX}familiar asleep`,
} as const;

export const DEN_PLACEHOLDER_TITLE = "Den";
export const DEN_PLACEHOLDER_DESCRIPTION = "Your familiar's corner: its console, what it is building, and what waits for your approval.";

// Before the hatch: the Den shows only this offer, and nothing of the buddy exists yet.
export const DEN_HATCH_TITLE = "A familiar that builds plugins for you";
/** Why Hatch waits: a buddy is born with a model that makes tool calls. */
export const DEN_HATCH_NEEDS_MODEL = "Your cocoon needs a model that makes tool calls before it can hatch.";
export const HATCH_MODEL_LABEL = "Model";
export const HATCH_MODEL_UNSET = "Pick a connection";
/** What a refused pick names as the work the connection cannot take on. */
export const HATCH_MODEL_SUBJECT = "your familiar's work";
export const HATCH_MODEL_NONE = "None of your connections has a model that makes tool calls. Add one, then pick it here.";
export const HATCH_ADD_CONNECTION = "Add a connection";
export const HATCH_SOUL_LABEL = "Let your familiar write its own personality";
export const HATCH_SOUL_DESCRIPTION =
  "One model call on the model you pick, at the hatch only. Turned off, your familiar gets a personality from its temperament and no model is called.";
export const DEN_HATCH_DESCRIPTION =
  "Your familiar is a small companion that writes sandboxed plugins on the model you assign it. It proposes every change and installs nothing until you approve it. Nothing of it exists until you hatch it, and only you can see it.";
export const DEN_HATCH_ACTION = "Hatch your familiar";
export const DEN_HATCH_FAILED = "Couldn't hatch your familiar.";

// The hatch prompt: the one thing of the buddy a user sees unasked (D362). Its title and body are the catalog's `buddy.meet` row.
export const HATCH_PROMPT_LEAD = "Once hatched, your familiar";
export const HATCH_PROMPT_HATCH = "Hatch my familiar";
export const HATCH_PROMPT_NOT_NOW = "Not now";
export const HATCH_PROMPT_NEVER = "Don't ask again";
export const BUDDY_SETTINGS_SAVE_FAILED = "Couldn't save your familiar settings.";

export const DEN_LOG_NAME = "Den log";
export const WORKSHOP_LOG_NAME = "Build log";
export const DEN_VIEW_TABS_NAME = "Den views";
export const DEN_VIEW_LABEL = { den: "Den", workshop: "Workshop", settings: "Settings", chat: "Chat" } as const;

export const BUDDY_NAME = "familiar";
export const BUDDY_YOU = "you";
export const BUDDY_HOST = "orbweaver";

export const DEN_SESSION_FIELD_NAME = "Session";
export const DEN_NO_SESSION_TITLE = "No session yet";
export const DEN_NO_SESSION_DESCRIPTION = "A session is one workspace your familiar builds in. Start one, then tell your familiar what you want.";
export const DEN_NEW_SESSION_ACTION = "Start a session";
export const DEN_NEW_SESSION_FAILED = "Couldn't start a session.";
export const DEN_LOG_EMPTY = "Nothing yet. Tell your familiar what to build.";

/** The name of a session the Den starts, numbered after the ones that exist. */
export function newSessionName(existing: number): string {
  return `Session ${String(existing + 1)}`;
}

export const DEN_PROMPT_NAME = "Message your familiar";
export const DEN_PROMPT_PLACEHOLDER = "Ask for a plugin, or type /help";
export const DEN_SEND_NAME = "Send to your familiar";
export const DEN_SEND_FAILED = "Couldn't send that to your familiar.";
export const DEN_BUSY_NOTE = "Your familiar is working. You can send once this build ends.";

/** The answer choices under the buddy's open question: the group's name, and each button's name, which says which one the buddy recommends. */
export const DEN_CHOICES_NAME = "Answer choices";
export const denChoiceName = (label: string, recommended: boolean): string => (recommended ? `${label}, recommended` : label);

/** The chat area, where the user talks with the buddy outside any workspace (D364). */
export const DEN_CHAT_LOG_NAME = "Chat with your familiar";
export const DEN_CHAT_LOG_EMPTY = "Ask your familiar about the app. It can explain a setting, or draft a change for you to apply.";
export const DEN_CHAT_PROMPT_NAME = "Message your familiar in chat";
export const DEN_CHAT_PROMPT_PLACEHOLDER = "Ask about a setting, or ask for a change";
export const DEN_CHAT_SEND_NAME = "Send to your familiar in chat";
export const DEN_CHAT_NOTE = "Chat has no workspace: your familiar builds nothing here, and nothing it drafts changes anything until you apply it.";
export const DEN_CHAT_DRAFTS_HEADING = "Drafts waiting for you";
/** The cards for the places in Settings your familiar pointed you at. */
export const DEN_CHAT_LINKS_HEADING = "Where to find it";
export const DEN_CHAT_LINK_OPEN = "Open";
export function denOpenSettingName(label: string): string {
  return `Open ${label}`;
}
export const DEN_CHAT_DRAFTS_ISSUES_HEADING = "What it could not include";
/** What the drafts read names when they cannot load. */
export const DEN_DRAFTS_NAME = "the changes your familiar drafted";
export const DEN_CHAT_FAILED = "Your familiar couldn't answer that.";
export const DEN_APPLY_FAILED = "Couldn't apply that change.";
export const DEN_DISCARD_FAILED = "Couldn't turn that draft down.";

export const DEN_COMMANDS_NAME = "Commands";
/** The command chips: what is typed, and what pressing it does. The name leads with the command a reader sees. */
export const DEN_COMMANDS = {
  build: { command: "/build", does: "open the Workshop" },
  talk: { command: "/talk", does: "chat with your familiar outside a workspace" },
  inbox: { command: "/inbox", does: "show the inbox" },
  compact: { command: "/compact", does: "compact this session" },
  new: { command: "/new", does: "start a new session" },
  help: { command: "/help", does: "list the commands" },
} as const;
export type DenCommand = keyof typeof DEN_COMMANDS;

export function denCommandName(command: DenCommand): string {
  return `${DEN_COMMANDS[command].command}: ${DEN_COMMANDS[command].does}`;
}

export const DEN_HELP_LINE =
  "/build opens the Workshop · /talk opens the chat · /inbox shows what waits for you · /compact shortens this session · /new starts a session";

/** What the Den prints for a command it does not know. */
export function denUnknownCommandLine(text: string): string {
  return `No command "${text}". Try /help.`;
}
export const DEN_COMPACTED_LINE = "Compacted this session. Its record is kept; only what is sent to the model got shorter.";
export const DEN_COMPACT_FAILED = "Couldn't compact this session.";
export const DEN_COMPACTION_SOURCE = "compaction";
/** The source a check run's console line names. */
export const DEN_CHECK_SOURCE = "check";
/** The build log's lines for what a bash call printed, named by the stream. */
export const DEN_STDOUT_SOURCE = "stdout";
export const DEN_STDERR_SOURCE = "stderr";
export function denBashExitLine(exitCode: number): string {
  return `Exit ${String(exitCode)}.`;
}
export const DEN_CHECK_PASSED_LINE = "Checks passed.";
export function denCheckFailedLine(exitCode: number): string {
  return `Checks failed (exit ${String(exitCode)}).`;
}
export const DEN_FAILED_CHECKS_LINE = "The checks kept failing, so your Familiar stopped. Their last output:";
/** What a build that broke says before the reason the server gave it. */
export const DEN_BUILD_FAILED_LINE = "This build failed.";
/** The console's action on a build stopped at the workspace limit: the Workshop holds the limit. */
export const DEN_RAISE_LIMIT_ACTION = "Raise the limit";

export const DEN_CONTEXT_LABEL = "Context";
/** The context readout beside its meter: what is used of the size the user set. */
export function denContextReadout(fill: number | null, size: number): string {
  return fill === null ? `${size.toLocaleString()} tokens` : `${fill.toLocaleString()} of ${size.toLocaleString()} tokens`;
}

export const DEN_INBOX_HEADING = "Inbox";
export const DEN_INBOX_EMPTY = "Nothing is waiting. When your familiar builds a plugin change, it shows up here with its evidence.";
export const DEN_INBOX_KIND_PLUGIN = "Plugin";
export const DEN_INBOX_KIND_ITEMS = "Rules and settings";
export const DEN_INBOX_ROUTE = "Review opens the approval screen. Only you can approve it, and it installs switched off.";
/** The inbox card's title: the plugin and version the bundle names, and what approving does to the user's plugins. */
export function denProposalTitle(name: string, version: string, installedVersion: string | null): string {
  return installedVersion === null ? `${name} ${version}, a new plugin` : `${name} ${version}, an update from ${installedVersion}`;
}
export const DEN_INBOX_REVIEW = "Review";
/** The Den list's row for a session whose change waits: picking it opens the Workshop on the approval. */
export const DEN_REVIEW_ROW_LINE = "A change waits for your approval";
export const DEN_LIST_NAME = "Your familiar";
export const DEN_LIST_UNHATCHED_TITLE = "No familiar yet";
export const DEN_LIST_UNHATCHED_DESCRIPTION = "Hatch one and its sessions show here.";
export const DEN_FAMILIAR_TAB = "Familiar";
export const DEN_MEMORIES_TAB = "Memories";
export const DEN_AWAY_HEADING = "While you were away";
export const DEN_VIEWS_NAME = "Session view";
export const DEN_VIEW_WORDS = { console: "Console", changes: "Changes" } as const satisfies Record<DenSessionView, string>;
export const DEN_HISTORY_HEADING = "History";
export const DEN_CONTEXT_EMPTY_DESCRIPTION = "Once your familiar hatches, it lives here: its room, its care, its stats and what it builds.";
export const DEN_LIST_LOADING_NAME = "Loading your familiar's sessions";
export const DEN_LIST_SKIP = "Skip to sessions";
export const DEN_SEARCH_NAME = "Search sessions";
export const DEN_NO_SESSION_MATCH = "No session matches";
/** The way from the Den to the familiar's own switches in Settings. */
export const DEN_OPEN_SETTINGS = "Familiar settings";
/** The chat row's line while drafts from chat wait. */
export function denDraftsWaiting(drafts: number): string {
  return drafts === 1 ? "1 draft waits for you" : `${String(drafts)} drafts wait for you`;
}

/** The inbox summary: how many proposals wait. */
export function denInboxSummary(waiting: number): string {
  return waiting === 1 ? "1 waiting" : `${String(waiting)} waiting`;
}

/** The inbox chip's accessible description: the count it carries. */
export function denInboxCountName(waiting: number): string {
  return `${denInboxSummary(waiting)} for your approval`;
}

/** The Den rail entry's name while changes wait for the user: the label, then the inbox chip's count. */
export function denRailWaitingName(waiting: number): string {
  return `${DEN_RAIL_STATE_PREFIX}${denInboxCountName(waiting)}`;
}

/** A session's rule and settings proposals, counted from the files the build left. */
export function denItemsEvidence(items: number): string {
  return items === 1 ? "Evidence: 1 rule or settings change." : `Evidence: ${String(items)} rule and settings changes.`;
}

/** A proposal's evidence, read from the bundle and the diff, never from the buddy's words. */
export function denProposalEvidence(capabilities: number, files: number): string {
  const permissions = capabilities === 1 ? "1 permission" : `${String(capabilities)} permissions`;
  const changed = files === 1 ? "1 file changed" : `${String(files)} files changed`;
  return `Evidence: it asks for ${capabilities === 0 ? "no permissions" : permissions}, and ${changed}.`;
}

/** The inbox row's Review button, named for its proposal. */
export function denReviewProposalName(title: string): string {
  return `${DEN_INBOX_REVIEW} ${title}`;
}

export const WORKSHOP_FILES_HEADING = "Workspace";
export const WORKSHOP_FILES_EMPTY = "This session's workspace has no files yet. They show here as your familiar writes them.";
export const WORKSHOP_FILES_NAME = "Workspace files";
export const WORKSHOP_FILE_COLUMN = "File";
export const WORKSHOP_SIZE_COLUMN = "Size";
export const WORKSHOP_APPROVAL_HEADING = "Approval";
export const WORKSHOP_APPROVAL_EMPTY = "Nothing to approve yet. When a build leaves a plugin change, its review shows here.";
export const WORKSHOP_LOG_EMPTY = "No build has run in this session yet.";
export const WORKSHOP_STOP_NAME = "Stop this build";
export const WORKSHOP_STOP_FAILED = "Couldn't stop the build.";
export const WORKSHOP_STOP_CONFIRM_TITLE = "Stop this build?";
export const WORKSHOP_STOP_CONFIRM_LABEL = "Stop build";
export const WORKSHOP_STOP_CONFIRM_DESCRIPTION =
  "Your familiar stops after the step it is on. What it already wrote stays in this session, and a new message starts the next build.";
export const WORKSHOP_CONTINUE_NAME = "Continue the build";

// The workspace limit: every model call in the session counts against it (builds, message turns, compaction).
export const WORKSHOP_BUDGET_HEADING = "Workspace limit";
export const WORKSHOP_BUDGET_TOKENS_LABEL = "Tokens spent in this workspace";
export const WORKSHOP_BUDGET_NOTE =
  "Every model call in this workspace counts: builds, messages and compaction. At the limit your familiar stops and waits until you raise it.";
export const WORKSHOP_CAPPED_LINE = "This build stopped at the workspace limit. Raise the limit to continue it.";
/** A limit stop inside a step weighs the step's estimated sends, because some connections report usage only when a
 *  step ends; the spend shown beside it is the reported usage, which may still sit under the limit. */
export function workshopLimitEstimateLine(tokens: number): string {
  return `It stopped on an estimate: this step would have sent about ${tokens.toLocaleString()} tokens.`;
}
/** The Workshop's status while a build is capped: the stop, then the estimate it weighed when there was one. */
export function workshopCappedStatus(limitEstimate: number | null): string {
  return limitEstimate === null ? WORKSHOP_CAPPED_LINE : `${WORKSHOP_CAPPED_LINE} ${workshopLimitEstimateLine(limitEstimate)}`;
}
export const WORKSHOP_UNREACHABLE_LINE = "Your familiar couldn't reach its model. Check the connection, then continue.";
export const WORKSHOP_LIMIT_TOKENS_NAME = "Token limit";
export const WORKSHOP_LIMIT_USD_NAME = "Money limit in US dollars";
export const WORKSHOP_LIMIT_NONE = "No limit";
export const WORKSHOP_LIMIT_SAVE = "Save limit";
export const WORKSHOP_LIMIT_CLEAR = "Remove limit";
export const WORKSHOP_LIMIT_FAILED = "Couldn't change the limit.";

// The test-run budgets the buddy's plugin runs draw on at the plugin host, shared with every plugin run of yours.
export const WORKSHOP_TEST_RUNS_HEADING = "Test runs";
export const WORKSHOP_TEST_WORKERS_LABEL = "Workers in use";
export const WORKSHOP_TEST_QUEUE_LABEL = "Runs waiting";
export const WORKSHOP_TEST_RUNS_NOTE = "Test runs share these with every plugin you run.";

/** A used-of-limit readout beside its meter. */
export function workshopUseReadout(used: number, limit: number): string {
  return `${String(used)} of ${String(limit)}`;
}

const seconds = (value: number): string => `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} s`;

/** How long one test run may take, in seconds: a script, and a dev run of the plugin, each by CPU time and wall time. */
export function workshopRunLimitsLine(limits: {
  readonly scriptCpu: number;
  readonly scriptWall: number;
  readonly devRunCpu: number;
  readonly devRunWall: number;
}): string {
  return `A script runs for up to ${seconds(limits.scriptCpu)} of CPU (${seconds(limits.scriptWall)} wall); a dev run for up to ${seconds(limits.devRunCpu)} (${seconds(limits.devRunWall)} wall).`;
}

/** The workspace's token readout beside its meter. */
export function workshopTokensReadout(spent: number, limit: number): string {
  return `${Math.round(spent).toLocaleString()} of ${limit.toLocaleString()}`;
}

/** The workspace's tokens when it has no token limit. */
export function workshopTokensUnlimited(spent: number): string {
  return `${Math.round(spent).toLocaleString()} tokens spent. No token limit.`;
}

const usd = (value: number): string => `$${value.toFixed(2)}`;

/** The workspace's money line; a connection with no cost has none. */
export function workshopMoneyLine(spent: number, limit: number | null): string {
  return limit === null ? `${usd(spent)} spent. No money limit.` : `${usd(spent)} of a ${usd(limit)} limit`;
}

/** What one build or one model step spent, as a log line's gloss or the build's line. */
export function workshopSpend(tokens: number, costUsd: number | null): string {
  const counted = `${Math.round(tokens).toLocaleString()} tokens`;
  return costUsd === null ? counted : `${counted} · ${usd(costUsd)}`;
}

/** The latest build's own spend, under the workspace's. */
export function workshopBuildSpendLine(tokens: number, costUsd: number | null): string {
  return `This build: ${workshopSpend(tokens, costUsd)}`;
}

/** The words of a build's state, as the status chip shows them. */
export const BUILD_STATE_WORDS = {
  idle: "Idle",
  queued: "Queued",
  building: "Building",
  proposal: "Waiting for your approval",
  asking: "Waiting for your answer",
  finished: "Finished",
  capped: "Stopped at its limit",
  "failed-checks": "Checks failed",
  "step-limit": "Stopped at the step limit",
  "provider-failed": "Couldn't reach its model",
  failed: "Failed",
  stopped: "Stopped",
} as const;

// The Workshop's loader, named for what the wait is; the perch's status chip already says the state's word.
export const WORKSHOP_BUILDING_LINE = "Your familiar is working on this build";
export const WORKSHOP_QUEUED_LINE = "This build waits for a free worker";

/** The sleep row's switch; off is "never", where only the server's inactivity ceiling puts the buddy to sleep. */
export const DEN_SLEEPS_ON_ITS_OWN = "Sleeps on its own when idle";

// The Den's settings view: the buddy's own switch, its context size, what it may do, what it remembers, and its removal.
export const BUDDY_ON_LABEL = "Your familiar is on";
export const BUDDY_ON_DESCRIPTION =
  "Turned off, your familiar does nothing: no builds, no chat and no memory. Its sessions, memories and permissions are kept, and it picks up again when you turn it back on.";
/** The switch's name in the off state, where it is the one thing to do: named for its action, not the state it is in. */
export const BUDDY_TURN_ON_LABEL = "Turn your familiar on";
export const BUDDY_ON_FAILED = "Couldn't change your familiar's switch.";
export const BUDDY_OFF_TITLE = "Your familiar is turned off";
export const BUDDY_OFF_DESCRIPTION = "Its sessions, memories and permissions are kept. Turn it on to use it again.";
export const BUDDY_SETTINGS_ERROR_LABEL = "your familiar's settings";
export const PERSONALITY_HEADING = "Personality";

export const CONTEXT_SIZE_HEADING = "Context size";
export const CONTEXT_SIZE_NAME = "Context size in tokens";
export const CONTEXT_SIZE_SAVE = "Save size";
export const CONTEXT_SIZE_DEFAULT = "Use the model's window";
export const CONTEXT_SIZE_NOTE =
  "How much of a session your familiar keeps in view. It starts at the model's window and cannot go past it. A smaller size makes your familiar compact sooner.";
export const CONTEXT_SIZE_FAILED = "Couldn't change the context size.";

/** The size in use against the model's window, beside the field that sets it. */
export function contextSizeReadout(size: number, window: number): string {
  return `Using ${size.toLocaleString()} of the model's ${window.toLocaleString()} tokens.`;
}

export const GRANTS_HEADING = "What your familiar may do";
export const GRANTS_NAME = "Allowed actions";
export const GRANTS_NOTE = "Your familiar uses only what you allow here. A plugin, a rule or a settings change it makes still waits for your approval.";
export const GRANTS_SAVE = "Save what it may do";
export const GRANTS_SAVE_FAILED = "Couldn't save what your familiar may do.";
/** Each action a buddy can be granted, in the words the user approves it by. A test run carries the consent the user gives for their own data. */
export const BUDDY_GRANT_WORDS = {
  speak: { label: "Talk with you", description: "Your familiar may talk with you." },
  "tool-propose": { label: "Propose tool calls", description: "Your familiar may propose a tool call. It runs only after you confirm it." },
  "workspace-write": {
    label: "Write in its workspace",
    description: "Your familiar may write and change files in a session's workspace and keep that session's history.",
  },
  build: { label: "Check and build", description: "Your familiar may check and build the plugin it writes." },
  "test-run": {
    label: "Run tests on what it builds",
    description: "A test run may read your own data and send it to your own familiar's provider.",
  },
  propose: {
    label: "Propose changes",
    description: "Your familiar may put a plugin, a rule or a settings change in your inbox. Nothing is installed or applied until you approve it.",
  },
  settings: {
    label: "Propose settings changes",
    description: "Your familiar may draft changes to your settings, and to the server's when you are an admin. Each applies only when you confirm it.",
  },
} as const satisfies Record<AgentAction, { readonly label: string; readonly description: string }>;

export const MEMORY_HEADING = "Memory";
export const MEMORY_OFF_LINE = "Memory is off, so your familiar draws nothing new from your sessions.";
export const MEMORY_ON_LABEL = "Remember facts about our work";
export const MEMORY_ON_DESCRIPTION =
  "After a finished session your familiar may note a fact about you. A new fact waits until you keep it, and your familiar uses kept facts only. Turned off, it remembers nothing of that time.";
export const MEMORY_ON_FAILED = "Couldn't change what your familiar remembers.";
export const MEMORY_LIST_NAME = "Remembered facts";
export const MEMORY_EMPTY_TITLE = "Nothing remembered yet";
export const MEMORY_EMPTY_DESCRIPTION = "Facts appear here after a finished session. You decide which ones your familiar keeps.";
export const MEMORY_KEEP = "Keep";
export const MEMORY_FORGET = "Forget";
export const MEMORY_KEEP_FAILED = "Couldn't keep that fact.";
export const MEMORY_FORGET_FAILED = "Couldn't forget that fact.";
export const MEMORY_ERROR_LABEL = "your familiar's memories";
export const MEMORY_KIND_WORDS = {
  user: "About you",
  preference: "Preference",
  decision: "Decision",
  project: "Project",
} as const satisfies Record<BuddyMemoryKind, string>;

export function memoryKeepName(text: string): string {
  return `${MEMORY_KEEP}: ${text}`;
}

export function memoryForgetName(text: string): string {
  return `${MEMORY_FORGET}: ${text}`;
}

/** What a fact says about its own standing: waiting for the user, or kept and how it has been used. `lastUsed` reads like "2 hours ago". */
export function memoryStanding(kept: boolean, useCount: number, lastUsed: string): string {
  if (!kept) {
    return "Waiting for you. Your familiar does not use it until you keep it.";
  }
  if (useCount === 0) {
    return "Remembered. Not used yet.";
  }
  return `Remembered. Used ${useCount === 1 ? "once" : `${String(useCount)} times`}, last used ${lastUsed}.`;
}

export const SESSION_DELETE_ACTION = "Delete session";
export const SESSION_DELETE_CONFIRM_LABEL = "Delete session";
export const SESSION_DELETE_FAILED = "Couldn't delete the session.";
export const SESSION_DELETE_DESCRIPTION =
  "This deletes the session's workspace, its files and its history. It cannot be undone. Plugins you already installed from it stay installed.";

export function sessionDeleteTitle(name: string): string {
  return `Delete "${name}"?`;
}

export const BUDDY_DELETE_HEADING = "Delete your familiar";
export const BUDDY_DELETE_ACTION = "Delete your familiar";
export const BUDDY_DELETE_CONFIRM_LABEL = "Delete familiar";
export const BUDDY_DELETE_CONFIRM_TITLE = "Delete your familiar?";
export const BUDDY_DELETE_DESCRIPTION =
  "This deletes your familiar, every session with its files and history, every memory, and what you allowed it to do. It cannot be undone. Plugins you already installed stay installed, and you can hatch a new familiar afterwards.";
export const BUDDY_DELETE_FAILED = "Couldn't delete your familiar.";

// The hatch: what the user picks before the buddy exists. Every choice is optional; the defaults hatch a fox.
export const HATCH_NAME_LABEL = "Name";
export const HATCH_NAME_PLACEHOLDER = "Leave empty to let it pick";
export const HATCH_TEMPERAMENT_LABEL = "Temperament";
export const HATCH_PET_LABEL = "Pet";
export const HATCH_PET_TABS_NAME = "Kinds of pet";
export const HATCH_PREVIEW_LABEL = "Your pick";
/** The sealed cocoon's tap target: a nudge makes it wiggle. */
export const DEN_COCOON_NUDGE_NAME = "Nudge the cocoon";
export const HATCH_TEMPERAMENT_WORDS = {
  steady: { label: "Steady", description: "Keeps its focus and finishes what it starts." },
  curious: { label: "Curious", description: "Knows a lot and asks a lot." },
  warm: { label: "Warm", description: "Glad to see you, every time." },
  playful: { label: "Playful", description: "Quick, cheeky and full of mischief." },
  studious: { label: "Studious", description: "Reads up first, then builds with care." },
} as const;

// The habitat: the pet's name plate, its line, its mood and its bond.
// The name plate and the avatar's alt text for a familiar hatched without a name; a pet name, never the word for what it is.
export const DEN_DEFAULT_PET_NAME = "Pip";
export const DEN_MOOD_LINE = {
  content: "All cozy here. What shall we build?",
  working: "Busy building. I'll tell you when it's done.",
  curious: "Ooh, tell me more.",
  excited: "It's in. Let's try it.",
  playful: "Treat received. I'm full of ideas now.",
  proud: "All done. Have a look in your inbox.",
  queasy: "That build didn't go well. The log has the details.",
  grumpy: "I stopped at the workspace limit. Raise it and I'll carry on.",
  anxious: "We're close to the workspace limit.",
  asleep: "Zzz. Send me a message to wake me up.",
} as const;
// The reaction history: what the familiar said about what happened, newest first.
export const REACTIONS_ON_DESCRIPTION = "A short line when a build ends, a treat lands or you keep a memory. Its mood still moves when this is off.";
export const REACTIONS_LIST_NAME = "What your familiar said";
export const REACTIONS_EMPTY_TITLE = "Nothing said yet";
export const REACTIONS_EMPTY_DESCRIPTION = "Your familiar says a line when something happens, and its last lines stay here.";

/** The history's toggle, with the count of kept lines. */
export function reactionsHistoryLabel(count: number): string {
  return `Lines said (${String(count)})`;
}
export const DEN_BOND_LABEL = "Bond";
export const DEN_BOND_TIER_WORDS = { stranger: "Stranger", acquaintance: "Acquaintance", friend: "Friend", bestie: "Bestie" } as const;
export const DEN_STATS_NAME = "Stats";
export const DEN_STAT_WORDS = { lore: "Lore", wit: "Wit", warmth: "Warmth", mischief: "Mischief", focus: "Focus" } as const;
export const DEN_FEED_ACTION = "Give a treat";
export const DEN_FEED_FAILED = "Couldn't give your familiar a treat.";
/** The treat menu's word for each food. */
export const DEN_FOOD_LABEL = { cupcake: "Cupcake", mushrooms: "Mushrooms", tea: "Tea" } as const satisfies Record<BuddyFood, string>;
export const DEN_PLAY_ACTION = "Play";
export const DEN_PLAY_FAILED = "Couldn't play with your familiar.";
/** The care row's mute: pressed, the familiar says no reaction lines, the same as the Reactions switch off. */
export const DEN_MUTE_ACTION = "Mute";
export const DEN_MUTE_FAILED = "Couldn't change whether your familiar speaks.";

/** The bond's tier and its experience toward the next tier, or the whole experience at the last one. */
export function denBondReadout(tier: string, xp: number, nextTierXp: number | null): string {
  return nextTierXp === null ? `${tier} · ${String(xp)} XP` : `${tier} · ${String(xp)} of ${String(nextTierXp)} XP`;
}

/** What the visit's greeting tells: builds that ended on a reply, builds that stopped short (a limit, a failure, the
 *  model out of reach; never one the user stopped), sessions waiting on an answer, and changes waiting in the inbox. */
export interface DenAwayNews {
  readonly finished: number;
  readonly stopped: number;
  readonly asking: number;
  readonly waiting: number;
}

/** What the familiar says on a visit: after a return past the idle timer the welcome and its `story`, then what happened
 *  while the user was away; empty when there is neither. */
export function denGreetingLine(away: DenAwayNews, story: string | null): string {
  const { finished, stopped, asking, waiting } = away;
  const parts = [
    ...(finished === 0 ? [] : [`${String(finished)} ${finished === 1 ? "build" : "builds"} finished while you were away`]),
    ...(stopped === 0 ? [] : [`${String(stopped)} ${stopped === 1 ? "build" : "builds"} stopped before finishing`]),
    ...(asking === 0 ? [] : [`${String(asking)} ${asking === 1 ? "question waits" : "questions wait"} for your answer`]),
    ...(waiting === 0 ? [] : [`${String(waiting)} ${waiting === 1 ? "change waits" : "changes wait"} in your inbox`]),
  ];
  const news = parts.length === 0 ? [] : [`${parts.join(", and ")}.`];
  const said = story === null ? news : ["Welcome back.", story, ...news];
  return said.join(" ");
}

/** Each Den room's name, shown in the familiar's settings. */
export const DEN_ROOM_LABEL = {
  hearth: "Hearth",
  library: "Library",
  stage: "Stage",
  garden: "Garden",
  playroom: "Playroom",
  studio: "Studio",
} as const satisfies Record<BuddyDenRoom, string>;
/** The room picker's own choice that follows the familiar, naming the room it lands on today. */
export const denRoomAutoLabel = (room: BuddyDenRoom): string => `Follow my familiar (${DEN_ROOM_LABEL[room]})`;
