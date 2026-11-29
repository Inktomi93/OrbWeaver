// The words of the Den and the Workshop (D362, D364), in a zero-import module so a spec reads the same names it renders.

export const DEN_SECTION_LABEL = "Den";

export const DEN_PLACEHOLDER_TITLE = "Den";
export const DEN_PLACEHOLDER_DESCRIPTION = "Your buddy's corner: its console, what it is building, and what waits for your approval.";

// Before the hatch: the Den shows only this offer, and nothing of the buddy exists yet.
export const DEN_HATCH_TITLE = "A buddy that builds plugins for you";
export const DEN_HATCH_DESCRIPTION =
  "Your buddy is a small companion that writes sandboxed plugins on the model you assign it. It proposes every change and installs nothing until you approve it. Nothing of it exists until you hatch it, and only you can see it.";
export const DEN_HATCH_ACTION = "Hatch your buddy";
export const DEN_HATCH_FAILED = "Couldn't hatch your buddy.";

export const DEN_LOG_NAME = "Den log";
export const WORKSHOP_LOG_NAME = "Build log";
export const DEN_VIEW_TABS_NAME = "Den views";
export const DEN_VIEW_LABEL = { den: "Den", workshop: "Workshop" } as const;

export const BUDDY_NAME = "buddy";
export const BUDDY_YOU = "you";
export const BUDDY_HOST = "orbweaver";
export const BUDDY_AVATAR_LABEL = "Your buddy";

export const DEN_SESSION_FIELD_NAME = "Session";
export const DEN_NO_SESSION_TITLE = "No session yet";
export const DEN_NO_SESSION_DESCRIPTION = "A session is one workspace your buddy builds in. Start one, then tell your buddy what you want.";
export const DEN_NEW_SESSION_ACTION = "Start a session";
export const DEN_NEW_SESSION_FAILED = "Couldn't start a session.";
export const DEN_LOG_EMPTY = "Nothing yet. Tell your buddy what to build.";

/** The name of a session the Den starts, numbered after the ones that exist. */
export function newSessionName(existing: number): string {
  return `Session ${String(existing + 1)}`;
}

export const DEN_PROMPT_NAME = "Message your buddy";
export const DEN_PROMPT_PLACEHOLDER = "Ask for a plugin, or type /help";
export const DEN_SEND_NAME = "Send to your buddy";
export const DEN_SEND_FAILED = "Couldn't send that to your buddy.";
export const DEN_BUSY_NOTE = "Your buddy is working. You can send once this build ends.";

export const DEN_COMMANDS_NAME = "Commands";
/** The command chips: what is typed, and what pressing it does. The name leads with the command a reader sees. */
export const DEN_COMMANDS = {
  build: { command: "/build", does: "open the Workshop" },
  inbox: { command: "/inbox", does: "show the inbox" },
  compact: { command: "/compact", does: "compact this session" },
  new: { command: "/new", does: "start a new session" },
  help: { command: "/help", does: "list the commands" },
} as const;
export type DenCommand = keyof typeof DEN_COMMANDS;

export function denCommandName(command: DenCommand): string {
  return `${DEN_COMMANDS[command].command}: ${DEN_COMMANDS[command].does}`;
}

export const DEN_HELP_LINE = "/build opens the Workshop · /inbox shows what waits for you · /compact shortens this session · /new starts a session";

/** What the Den prints for a command it does not know. */
export function denUnknownCommandLine(text: string): string {
  return `No command "${text}". Try /help.`;
}
export const DEN_COMPACTED_LINE = "Compacted this session. Its record is kept; only what is sent to the model got shorter.";
export const DEN_COMPACT_FAILED = "Couldn't compact this session.";
export const DEN_COMPACTION_SOURCE = "compaction";

export const DEN_CONTEXT_LABEL = "Context";
/** The context readout beside its meter: what is used of the size the user set. */
export function denContextReadout(fill: number | null, size: number): string {
  return fill === null ? `${size.toLocaleString()} tokens` : `${fill.toLocaleString()} of ${size.toLocaleString()} tokens`;
}

export const DEN_INBOX_HEADING = "Inbox";
export const DEN_INBOX_EMPTY = "Nothing is waiting. When your buddy builds a plugin change, it shows up here with its evidence.";
export const DEN_INBOX_KIND_PLUGIN = "Plugin";
export const DEN_INBOX_ROUTE = "Review opens the approval screen. Only you can approve it, and it installs switched off.";
export const DEN_INBOX_REVIEW = "Review";

/** The inbox summary: how many proposals wait. */
export function denInboxSummary(waiting: number): string {
  return waiting === 1 ? "1 waiting" : `${String(waiting)} waiting`;
}

/** The inbox chip's accessible description: the count it carries. */
export function denInboxCountName(waiting: number): string {
  return `${denInboxSummary(waiting)} for your approval`;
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
export const WORKSHOP_FILES_EMPTY = "The files show here once your buddy proposes a change.";
export const WORKSHOP_FILES_NAME = "Workspace files";
export const WORKSHOP_FILE_COLUMN = "File";
export const WORKSHOP_CHANGE_COLUMN = "Change";
export const WORKSHOP_APPROVAL_HEADING = "Approval";
export const WORKSHOP_APPROVAL_EMPTY = "Nothing to approve yet. When a build leaves a plugin change, its review shows here.";
export const WORKSHOP_LOG_EMPTY = "No build has run in this session yet.";
export const WORKSHOP_STOP_NAME = "Stop this build";
export const WORKSHOP_STOP_FAILED = "Couldn't stop the build.";
export const WORKSHOP_STOP_CONFIRM_TITLE = "Stop this build?";
export const WORKSHOP_STOP_CONFIRM_LABEL = "Stop build";
export const WORKSHOP_STOP_CONFIRM_DESCRIPTION =
  "Your buddy stops after the step it is on. What it already wrote stays in this session, and a new message starts the next build.";
export const WORKSHOP_CONTINUE_NAME = "Continue with a higher cap";
export const WORKSHOP_SPEND_LABEL = "Tokens this build";

/** The cap readout beside its meter. */
export function workshopSpendReadout(spent: number, cap: number): string {
  return `${spent.toLocaleString()} of ${cap.toLocaleString()}`;
}

/** The money cap line, when the build has one. */
export function workshopUsdCapLine(usdCap: number | null, costUsd: number | null): string | null {
  if (usdCap === null) {
    return null;
  }
  return costUsd === null ? `Money cap $${usdCap.toFixed(2)}` : `$${costUsd.toFixed(2)} of a $${usdCap.toFixed(2)} cap`;
}

/** The words of a build's state, as the status chip shows them. */
export const BUILD_STATE_WORDS = {
  idle: "Idle",
  queued: "Queued",
  building: "Building",
  proposal: "Waiting for your approval",
  finished: "Finished",
  capped: "Reached its cap",
  "failed-checks": "Checks failed",
  "step-limit": "Stopped at the step limit",
  failed: "Failed",
  stopped: "Stopped",
} as const;
