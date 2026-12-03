// The words of the Den and the Workshop (D362, D364), in a module with only type imports so a spec reads the same names it renders.

import type { BuddyFood, BuddyMemoryKind, BuddyStat } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import type { BuddyDenRoom } from "@orb/contracts/settings";
import type { DenSessionView } from "#state";

export const DEN_SECTION_LABEL = "Den";
/** The familiar's preset picker: the labels of the two arms that mean "the loop's own sampling" and "the chat preset",
 *  rather than a named preset. */
export const DEN_PRESET_DEFAULTS_LABEL = "Loop defaults";
export const DEN_PRESET_SAME_AS_CHAT_LABEL = "Same as chat";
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
export const HATCH_MODEL_PICK_NEXT = "Pick one from the list above.";
export const HATCH_MODEL_PICK_ACTION = "Choose a model";
export const HATCH_SOUL_LABEL = "Let your familiar write its own personality";
export const HATCH_SOUL_DESCRIPTION =
  "One model call on the model you pick, at the hatch only. Turned off, your familiar gets a personality from its temperament and no model is called.";
export const DEN_HATCH_DESCRIPTION =
  "Something is waiting in the cocoon: a small familiar that builds sandboxed plugins for you on the model you give it. It proposes every change and installs nothing until you approve it, and only you can see it.";
export const DEN_HATCH_ACTION = "Hatch your familiar";
export const HATCH_SURPRISE_NOTE = "It picks its own look, and it names itself. You can change both whenever you like.";
/** The popup the Den's Hatch opens: the one place the hatch is chosen, and it closes before the cocoon plays. */
export const HATCH_POPUP_TITLE = "Hatch a familiar";
export const HATCH_CONFIRM_ACTION = "Hatch";
export const HATCH_LOOK_LABEL = "Look";
export const HATCH_LOOK_SURPRISE = "Surprise me";
export const HATCH_LOOK_SURPRISE_DESCRIPTION = "A random creature and temperament, and your familiar names itself.";
export const HATCH_LOOK_DRAWN = "Draw my own";
export const HATCH_LOOK_DRAWN_DESCRIPTION = "Draw a familiar sheet on your Image generation model.";
/** Why Draw my own cannot hatch yet: the sheet is drawn, and picked, before there is a familiar to hatch. */
export const HATCH_LOOK_NEEDS_SHEET = "Draw a familiar sheet and pick it before you hatch.";
/** The folded-away choice controls: the hatch is a surprise unless the user asks for control. */
export const HATCH_MORE_CHOICES_ACTION = "More choices";
export const DEN_HATCH_FAILED = "Couldn't hatch your familiar.";

// The hatch prompt: the one thing of the buddy a user sees unasked (D362). Its title and body are the catalog's `buddy.meet` row.
export const HATCH_PROMPT_LEAD = "Once hatched, your familiar";
export const HATCH_PROMPT_HATCH = "Hatch my familiar";
export const HATCH_PROMPT_NOT_NOW = "Not now";
export const HATCH_PROMPT_NEVER = "Don't ask again";
export const BUDDY_SETTINGS_SAVE_FAILED = "Couldn't save your familiar settings.";

export const DEN_LOG_NAME = "Den log";
export const WORKSHOP_LOG_NAME = "Build log";

export const BUDDY_NAME = "familiar";
export const BUDDY_YOU = "you";
export const BUDDY_HOST = "orbweaver";

export const DEN_NO_SESSION_TITLE = "No session yet";
export const DEN_NO_SESSION_DESCRIPTION =
  "Start a session to give your familiar a workspace where it builds a plugin from what you tell it. Fork a plugin to start from one you already have.";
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
/** The chat row's line in the list: chat is talk, where a session is where the familiar builds. */
export const DEN_CHAT_ROW_LINE = "Talk about the app. It builds nothing here.";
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
  build: { command: "/build", does: "open Changes" },
  talk: { command: "/talk", does: "chat with your familiar outside a workspace" },
  compact: { command: "/compact", does: "compact this session" },
  new: { command: "/new", does: "start a session" },
  help: { command: "/help", does: "list the commands" },
} as const;
export type DenCommand = keyof typeof DEN_COMMANDS;

export function denCommandName(command: DenCommand): string {
  return `${DEN_COMMANDS[command].command}: ${DEN_COMMANDS[command].does}`;
}

/** /help's answer: every command in the registry's own order and words, so a new command or a reworded verb cannot
 *  leave it stale. It is the chips' label chain (`denCommandName`), not a second restatement. */
export const DEN_HELP_LINE = (Object.keys(DEN_COMMANDS) as DenCommand[]).map(denCommandName).join(" · ");

/** The command palette's door to the Den's list: an ACTION, never a console command, and it carries no count. */
export const DEN_PALETTE_INBOX_LABEL = "Open inbox";
export const DEN_PALETTE_INBOX_DESCRIBE = "Show what waits for your approval";

/** What the Den prints for a command it does not know. */
export function denUnknownCommandLine(text: string): string {
  return `No command "${text}". Try /help.`;
}
export const DEN_COMPACTED_LINE = "Compacted this session. Its record is kept; only what is sent to the model got shorter.";
/** The console's line for the step after a compaction, whose reply is the model restating its own notes, not the user's. */
export const DEN_RESTATEMENT_LINE = "Picked up where it left off after compaction.";
export const DEN_COMPACT_FAILED = "Couldn't compact this session.";
export const DEN_COMPACTION_SOURCE = "compaction";
export const DEN_RESTATEMENT_SOURCE = "restatement";
/** The source a check run's console line names. */
export const DEN_CHECK_SOURCE = "check";
/** The console's label for the model's own thinking, drawn folded above its reply. */
export const DEN_THINKING_SOURCE = "thinking";
/** How much of a tool answer's first line the console shows; the Workshop's build log holds the rest. */
export const DEN_RESULT_PREVIEW_MAX = 200;
/** A tool answer's one console line: its first line, capped so a long error path cannot take the pane. */
export function denResultPreview(line: string): string {
  return line.length <= DEN_RESULT_PREVIEW_MAX ? line : `${line.slice(0, DEN_RESULT_PREVIEW_MAX).trimEnd()}…`;
}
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

/** The units an activity row's collapsed line counts, in the one order it counts them: the offered tools'
 *  categories — a command, an edit, a tool — and the reasoning between them. */
export const DEN_ACTIVITY_UNITS = ["command", "edit", "thought", "tool"] as const;
/** A stored tool call's verdict, as an expanded row names it. */
export const DEN_CALL_STATUS_WORDS = { ok: "ok", failed: "failed", refused: "refused" } as const;
export type DenCallStatus = keyof typeof DEN_CALL_STATUS_WORDS;
/** What an activity row says while nothing in it has finished: the first running item's own status. */
export const DEN_RUNNING_THOUGHT = "Thinking…";
export const DEN_RUNNING_COMMAND = "Running command…";
/** Code-mode work: the call is preparing the commands it will run. */
export const DEN_RUNNING_CODE = "Preparing code…";
export const DEN_RUNNING_EDIT = "Writing a file…";
/** Any tool that is not a shell or a file writer: the ask, a settings draft, a plugin's own tool. */
export const DEN_RUNNING_TOOL = "Running a tool…";
/** The word a row wears while something in it is still at work. */
export const DEN_ACTIVITY_LIVE = "working";
/** A question the familiar is waiting on: the row names who it waits for, never a tool id. */
export const DEN_WAITING_ANSWER = "Waiting for your answer…";
/** The marker a row wears while a question it holds is unanswered. */
export const DEN_ACTIVITY_WAITING = "waiting";
/** The console's line while the server waits on an answer whose step is not stored yet (the agent-sdk wire, D370): the
 *  question cannot print, so the prompt takes the user's answer and the line says so. */
export const DEN_ANSWER_WAITED_LINE = "Your familiar is waiting on your answer. Type it here.";
/** The console's line for a build that stopped at a question nobody answered: the question stays in the log, its choices
 *  are gone, and a message starts the next build. */
export const DEN_ASK_CLOSED_LINE = "This build stopped at that question. Send a message to start the next one.";
/** The names an expanded call prints its own arguments and its answer under. */
export const DEN_CALL_SCRIPT = "command";
export const DEN_CALL_EXIT = "exit";
/** An answer that is not a JSON object: the tool's own words. */
export const DEN_CALL_RESULT = "result";
export const DEN_FAILED_CHECKS_LINE = "The checks kept failing, so your Familiar stopped. Their last output:";
/** What a build that broke says before the reason the server gave it. */
export const DEN_BUILD_FAILED_LINE = "This build failed.";
/** The disclosure that holds a failed build's own reason, as the server gave it. */
export const WORKSHOP_FAILURE_DETAILS = "Details";
export const DEN_BUILD_FAILED_DETAIL_HINT = "Its reason is under Details in Changes.";
/** The console's action on a build stopped at the workspace limit: the Workshop holds the limit. */
export const DEN_RAISE_LIMIT_ACTION = "Raise the limit";

/** What the familiar's pane says while its companion read is pending, so a skeleton is never a silent stack of bars. */
export const DEN_BAND_LOADING_NAME = "Loading your familiar";
export const DEN_FAMILIAR_LOADING_NAME = "Loading your familiar's details";

export const DEN_CONTEXT_LABEL = "Context";
/** The context readout beside its meter: what is used of the size the user set. */
export function denContextReadout(fill: number | null, size: number): string {
  return fill === null ? `${size.toLocaleString()} tokens` : `${fill.toLocaleString()} of ${size.toLocaleString()} tokens`;
}

const REVIEW_WORD = "Review";
/** The Den list's row for a session whose change waits: picking it opens its Changes on the approval. */
export const DEN_REVIEW_ROW_LINE = "A change waits for your approval";
export const DEN_LIST_UNHATCHED_TITLE = "No familiar yet";
/** The list's way to the hatch form on a phone, where the list is the whole screen; the form's own submit is the hatch itself, so the two never share a name. */
export const DEN_LIST_HATCH_ACTION = "Open the hatch form";
export const DEN_LIST_UNHATCHED_DESCRIPTION = "Hatch one and its sessions show here.";
/** The same line where the hatch form already stands open beside the list. */
export const DEN_LIST_UNHATCHED_BESIDE_DESCRIPTION = "Hatch one in the form beside this list, and its sessions show here.";
export const DEN_FAMILIAR_TAB = "Familiar";
export const DEN_MEMORIES_TAB = "Memories";
/** The familiar's own rule-fire readout: which rule it made fired, what that rule does, and how the fire ended. */
export const DEN_RULE_FIRES_TAB = "Rule fires";
export const DEN_RULE_FIRES_HEADING = "Rule fires";
/** The list's accessible name: the tab's own word, so a screen reader can say what the rows belong to. */
export const DEN_RULE_FIRES_LIST_NAME = "Rule fires";
export const DEN_FIRES_LOADING_NAME = "Loading your familiar's rule fires";
export const DEN_FIRES_EMPTY_TITLE = "No rule has fired yet";
export const DEN_FIRES_EMPTY_DESCRIPTION = "When a rule your familiar made fires, this tab shows the rule, what it did and how it ended.";
/** A fire row's room line: the room a chat-scoped rule watches. */
export function denFireRoomLine(roomName: string): string {
  return `In ${roomName}`;
}
/** A fire row for a rule that watches every chat: it has no one room to name. */
export const DEN_FIRE_GLOBAL_ROOM = "No room — this rule watches every chat";
/** A fire row whose rule watched a room its owner can no longer open. */
export const DEN_FIRE_LEFT_ROOM = "In a chat you've left";
export const DEN_AWAY_HEADING = "While you were away";
export const DEN_VIEWS_NAME = "Session view";
export const DEN_VIEW_WORDS = { console: "Console", changes: "Changes" } as const satisfies Record<DenSessionView, string>;
export const DEN_CONTEXT_EMPTY_DESCRIPTION = "Once your familiar hatches, it lives here: its room, its care, its stats and what it builds.";
export const DEN_LIST_LOADING_NAME = "Loading your familiar's sessions";
/** The familiar's pane while its own read is in flight: a hatch has just landed and the read starts then, so the pane says
 *  what it is doing in words, in the line slot the familiar's own line settles into, beside stand-in bars that hold
 *  the shape it settles into. */
export const DEN_LOADING_LINE = "Loading your familiar…";
export const DEN_LIST_SKIP = "Skip to sessions";
export const DEN_SEARCH_NAME = "Search sessions";
export const DEN_NO_SESSION_MATCH = "No session matches";
/** The way from the Den to the familiar's own switches in Settings. */
export const DEN_OPEN_SETTINGS = "Familiar settings";
/** The familiar's group in Settings, as its nav and its region name it. */
export const FAMILIAR_SETTINGS_GROUP_LABEL = "Familiar";
/** The chat row's line while drafts from chat wait. */
export function denDraftsWaiting(drafts: number): string {
  return drafts === 1 ? "1 draft waits for you" : `${String(drafts)} drafts wait for you`;
}

// How many proposals wait.
function waitingCount(waiting: number): string {
  return waiting === 1 ? "1 waiting" : `${String(waiting)} waiting`;
}

/** How many changes wait for the user, as the rail entry's name says it. */
function denInboxCountName(waiting: number): string {
  return `${waitingCount(waiting)} for your approval`;
}

/** The Den rail entry's name while changes wait for the user: the label, then how many wait. */
export function denRailWaitingName(waiting: number): string {
  return `${DEN_RAIL_STATE_PREFIX}${denInboxCountName(waiting)}`;
}

/** The list's Review row, named for the session whose change waits. */
export function denReviewProposalName(title: string): string {
  return `${REVIEW_WORD} ${title}`;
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
/** The console's closing line for a build that used every step the loop allows: the ceiling is the stop, not a failure. */
export const WORKSHOP_STEP_LIMIT_LINE = "This build stopped at its step limit. Continue it to go on.";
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
/** A reply cut off mid-step: its output cap ran out on the thinking, or the provider's stream ended inside a tool
 *  call. Neither is the buddy's doing, and the record it left is whole, so continuing it costs nothing. */
export const WORKSHOP_TRUNCATED_LINE = "Your familiar's reply was cut off before it finished. Continue the build to go on.";
export const WORKSHOP_LIMIT_TOKENS_NAME = "Token spend limit";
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
  truncated: "Waiting for you to continue",
  "provider-failed": "Couldn't reach its model",
  failed: "Failed",
  stopped: "Stopped",
} as const;

// The Workshop's loader, named for what the wait is; the perch's status chip already says the state's word.
export const WORKSHOP_BUILDING_LINE = "Your familiar is working on this build";
export const WORKSHOP_QUEUED_LINE = "This build waits for a free worker";

/** The minutes field under the sleep switch: the leaf's label names the row's switch, so the count says what it sets. */
export const DEN_SLEEP_MINUTES_LABEL = "Idle minutes before it sleeps";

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
/** The rule-fire readout's failure label, in the noun-phrase shape `QueryErrorState` takes. */
export const DEN_FIRES_ERROR_LABEL = "your familiar's rule fires";

export const CONTEXT_SIZE_HEADING = "Context size";
export const CONTEXT_SIZE_NAME = "Context size in tokens";
export const CONTEXT_SIZE_DEFAULT = "Use the model's window";
export const CONTEXT_SIZE_NOTE =
  "How much of a session your familiar keeps in view. This is the token setting that trims history: a smaller size makes your familiar compact sooner. It starts at the model's window and cannot go past it.";
export const CONTEXT_SIZE_FAILED = "Couldn't change the context size.";

/** The size in use against the model's window, said only when it is below the window: at the window the field's placeholder
 *  already shows the number. */
export function contextSizeReadout(size: number, window: number): string | null {
  return size < window ? `Using ${size.toLocaleString()} of the model's ${window.toLocaleString()} tokens.` : null;
}

export const GRANTS_HEADING = "What your familiar may do";
export const GRANTS_NAME = "Allowed actions";
export const GRANTS_NOTE =
  "Your familiar uses only what you allow here. Talking with it needs no permission, and anything it proposes still waits for your approval.";
export const GRANTS_SAVE = "Save what it may do";
/** Beside the grants Save: unlike the context size and the switches, this editor holds its changes until it is saved. */
export const GRANTS_SAVE_NOTE = "Changes take effect when you save.";
export const GRANTS_SAVE_FAILED = "Couldn't save what your familiar may do.";
/** Each action a buddy can be granted, in the words the user approves it by. Each description names what that action's server check gates and nothing
 *  another action gates. A test run carries the consent the user gives for their own data. */
export const BUDDY_GRANT_WORDS = {
  "workspace-write": {
    label: "Write in its workspace",
    description: "Your familiar may write and change files in a session's workspace and keep that session's history.",
  },
  build: { label: "Check and build", description: "Your familiar may check and build the plugin it writes." },
  "test-run": {
    label: "Run and test what it builds",
    description:
      "Your familiar may run its plugin and its scripts and read their logs. A run may read your own data and send it to your own familiar's provider.",
  },
  propose: {
    label: "Propose rules and connections",
    description:
      "Your familiar may put an automation rule or a model connection in your inbox, and see which connections you have to draft one. Nothing is applied until you approve it.",
  },
  settings: {
    label: "Propose settings changes",
    description: "Your familiar may draft changes to your settings, and to the server's when you are an admin. Each applies only when you confirm it.",
  },
} as const satisfies Record<AgentAction, { readonly label: string; readonly description: string }>;

export const MEMORY_HEADING = "Memory";
export const MEMORY_OFF_LINE = "Memory is off, so your familiar draws nothing new from your sessions.";
export const MEMORY_ON_LABEL = "Remember facts about your work";
export const MEMORY_ON_DESCRIPTION =
  "After a finished session your familiar may note a fact about you. A new fact waits until you keep it, and your familiar uses kept facts only. Turned off, it remembers nothing of that time.";
export const MEMORY_ON_FAILED = "Couldn't change what your familiar remembers.";
export const MEMORY_LIST_NAME = "Remembered facts";
export const MEMORY_EMPTY_TITLE = "Nothing remembered yet";
/** Shown only while memory is on: with it off no fact is coming, and the off line above says so. */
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

export const SESSION_DELETE_FAILED = "Couldn't delete the session.";
export const SESSION_DELETE_DESCRIPTION =
  "This deletes the session's workspace, its files and its history. It cannot be undone. Plugins you already installed from it stay installed.";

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
  proud: "All done. Have a look in Changes.",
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
/** Under a bond with no experience yet: the empty bar is the start, and this says how it moves. */
export const DEN_BOND_START_HINT = "Give a treat or play to start your bond.";
export const DEN_STATS_NAME = "Stats";
export const DEN_STAT_WORDS = { lore: "Lore", wit: "Wit", warmth: "Warmth", mischief: "Mischief", focus: "Focus" } as const;
/** How each stat grows, from the host events that grow it: a build landing or a plugin you approve, talking, a treat or a kept
 *  memory, play, and a build starting or failing. Each event grows its stat by one. */
export const DEN_STAT_GROWTH = {
  lore: "Grows when a build lands or you approve a plugin.",
  wit: "Grows when you talk with your familiar.",
  warmth: "Grows with each treat and each memory you keep.",
  mischief: "Grows when you play with it.",
  focus: "Grows when a build starts or fails.",
} as const satisfies Record<BuddyStat, string>;
export const DEN_FEED_ACTION = "Give a treat";
export const DEN_FEED_FAILED = "Couldn't give your familiar a treat.";
/** The treat menu's word for each food. */
export const DEN_FOOD_LABEL = { cupcake: "Cupcake", mushrooms: "Mushrooms", tea: "Tea" } as const satisfies Record<BuddyFood, string>;
export const DEN_PLAY_ACTION = "Play";
export const DEN_PLAY_FAILED = "Couldn't play with your familiar.";
/** The care row's mute switch: on, the familiar says no reaction lines, the same as the Reactions switch off. */
export const DEN_MUTE_ACTION = "Mute reactions";
/** The care row's overflow menu, holding the choices that are about the familiar rather than its care. */
export const DEN_MORE_ACTIONS = "More about your familiar";
export const DEN_MUTE_FAILED = "Couldn't change whether your familiar speaks.";

/** The bond's tier and its experience toward the next tier, or the whole experience at the last one. */
export function denBondReadout(tier: string, xp: number, nextTierXp: number | null): string {
  return nextTierXp === null ? `${tier} · ${String(xp)} XP` : `${tier} · ${String(xp)} of ${String(nextTierXp)} XP`;
}

/** What the visit's greeting tells: builds that ended on a reply, builds that stopped short (a limit, a failure, the
 *  model out of reach; never one the user stopped), sessions waiting on an answer, and changes waiting for approval. */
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
    ...(waiting === 0 ? [] : [`${String(waiting)} ${waiting === 1 ? "change waits" : "changes wait"} for your approval`]),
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
