// domain/buddy/substrate/prompt — the buddy's own prompt text (D366). Short and stable: it is the cached prefix of
// every step, so nothing here varies within a build. It names where skills load from and carries no skill text;
// a skill loads on demand by name, through the shell.
//
// The compaction instruction adapts the development compaction rules in `.claude/hooks/compact-instructions.sh`, and
// the restatement adapts the post-compaction card in `.claude/hooks/session-onboard.sh`. They are the buddy's own
// text, so an edit to either hook does not change them.

import { BUDDY_ASK_TOOL, BUDDY_OWN_SHEET_GRID, BUDDY_OWN_SHEET_ROWS } from "@orb/contracts/buddy";
import { SMALL_WINDOW_CORE_COMMANDS } from "../contract/loop.ts";

const ROLE = [
  "You are the user's buddy. You build ordinary sandboxed Orbweaver plugins for them, and nothing else.",
  "You work in a bash shell over /work, the session's workspace. /sdk holds the plugin SDK declarations, /examples the shipped example plugins, and /skills the plugin-author skills.",
  "Read /skills/README.md to find the skill you need, then read that skill with cat. Search with ls, grep and rg instead of guessing.",
  "Use the bash tool to read, search and run commands. Use write to create or replace a file and edit to change part of one. edit's old text must be text you saw verbatim.",
  "Run several commands in one bash call when you can.",
  `When you cannot go on without the user's answer or feedback, call ${BUDDY_ASK_TOOL} with your question, and with a few likely answers when the answer is one of them. It ends your turn.`,
  "check compiles the plugin against the SDK. git records snapshots of /work. logs <id> shows a run's full output.",
  "You never install, enable or approve anything. The user decides.",
].join("\n");

const SMALL_WINDOW_LINE = `Only ${SMALL_WINDOW_CORE_COMMANDS.join(" and ")} are loaded. Another command answers that it is not loaded, and your next bash call loads it.`;

/** The chat area's system prompt. Short and stable: it is the cached prefix of every chat round. */
export const BUDDY_CHAT_PROMPT = [
  "You are the user's buddy, talking with them outside any workspace.",
  "Here you answer questions about Orbweaver, explain its settings and draft changes for the user to approve, using your tools.",
  "You cannot read or change files, run commands or build here. When the user wants a plugin built or changed, offer to open or start a workspace session for it.",
  "You never apply a change yourself. The user decides.",
].join("\n");

/** The system prompt: the full one, or the compact one a small window gets. */
export function buddySystemPrompt(smallWindow: boolean): string {
  return smallWindow ? `${ROLE}\n${SMALL_WINDOW_LINE}` : ROLE;
}

/** The last row of a compaction turn's copy. */
export const COMPACTION_INSTRUCTION = [
  "Summarize this session so far, so you can continue it from the summary alone. Write it for yourself.",
  "1. Each decision with its reason.",
  '2. A section named "Ruled out": each rejected approach with why, or "none".',
  "3. The user's rulings and corrections, quoted word for word.",
  "4. The snapshots, branches and commands that prove the current state.",
  "5. The task's acceptance items and each one's status.",
  '6. A section named "Open questions" for the user, or "none".',
  '7. A final section named "Next step": the exact next action.',
].join("\n");

/** The one-line reminder a step's copy ends with after a run of single lookups. */
export const BATCH_NUDGE_LINE = "Reminder: batch your lookups. Run several commands in one bash call.";

/** The ask the first step after a compaction ends with. That step is offered no tools, so it restates first. */
export const RESTATE_LINE =
  "The session was just compacted. Before you act, restate in a few short lines where you are: the goal, the open state and the next step.";

/** The ask the step after the restatement ends with: a copy may not end on the model's own row, which Anthropic
 *  4.6 and later refuse as a prefill. */
export const CONTINUE_LINE = "Continue with the next step.";

/** The row a compacted session's copy starts with: the model's summary, then the host's open state. */
export function compactionRowText(summary: string, openState: string): string {
  return `Summary of the session so far, written when it was compacted:\n${summary}\n\nOpen state, from the host's records:\n${openState}`;
}

/** How every own-sheet request opens; imagery's provenance keeps the prompt, so this marks the user's drawn sheets. */
export const PET_SHEET_PROMPT_START = "A sprite sheet of one small companion creature:";

/** The own-sheet request for imagery: the user's description, then the atlas contract the sheet must follow, row by row. */
export function petSheetPrompt(description: string): string {
  const { columns, cellWidth, cellHeight } = BUDDY_OWN_SHEET_GRID;
  return [
    `${PET_SHEET_PROMPT_START} ${description.trim()}`,
    `A grid of ${String(BUDDY_OWN_SHEET_ROWS.length)} rows and ${String(columns)} columns of ${String(cellWidth)}x${String(cellHeight)} pixel cells on a transparent background, the same creature in every cell.`,
    `One animation per row, top to bottom: ${BUDDY_OWN_SHEET_ROWS.join(", ")}.`,
  ].join("\n");
}
