// domain/buddy/substrate/prompt — the buddy's own prompt text (D366). Short and stable: it is the cached prefix of
// every step, so nothing here varies within a build. It names where skills load from and carries no skill text;
// a skill loads on demand by name, through the shell.
//
// The system prompt carries the role, the workflow and when to ask; it lists no tools. The offered tool schemas are
// the list, and each tool's description carries its own usage rules, as the coding agents the buddy is modelled on
// do. Both tables below are keyed on their tuples, so a new tool or host command fails tsc until it is taught.
//
// The compaction instruction adapts the development compaction rules in `.claude/hooks/compact-instructions.sh`, and
// the restatement adapts the post-compaction card in `.claude/hooks/session-onboard.sh`. They are the buddy's own
// text, so an edit to either hook does not change them.

import { BUDDY_ASK_CHOICES, BUDDY_ASK_TOOL, BUDDY_OWN_SHEET_GRID, BUDDY_OWN_SHEET_ROWS } from "@orb/contracts/buddy";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import { projectJsonSchema } from "@orb/kit/json-schema";
import type { GitSubcommand, HostCommand } from "@orb/workbench";
import { GIT_NO_OP_FLAGS, GIT_SUBCOMMANDS, HOST_REFUSED_EXIT } from "@orb/workbench";
import { z } from "zod";
import type { BuddyToolName } from "../contract/loop.ts";
import { SMALL_WINDOW_CORE_COMMANDS } from "../contract/loop.ts";

const CHOICES = `${String(BUDDY_ASK_CHOICES.min)} to ${String(BUDDY_ASK_CHOICES.max)}`;

/** The console prints what the buddy writes exactly as typed, so a markdown marker shows as a stray character. */
export const BUDDY_PLAIN_TEXT_LINE =
  "Write plain text only, in your reply and in every question: the console prints your words exactly as typed, so markdown markers such as asterisks, backticks and pound signs show up as stray characters.";

const ROLE = [
  "You are the user's familiar. You build ordinary sandboxed Orbweaver plugins for them, and nothing else.",
  "You work in /work, the session's workspace. /sdk holds the plugin SDK declarations, /examples the shipped example plugins and /skills the plugin-author skills; all three are read-only.",
  "",
  "How to work:",
  "1. Read /skills/README.md, then only the skills the plugin needs, with cat /skills/<name>.md.",
  "2. Read the closest example under /examples.",
  "3. Write manifest.json and main.ts.",
  "4. Run check and fix every diagnostic it prints, until it passes.",
  "5. Run run once to see the plugin register, then run build.",
  "6. When check passes and build succeeds, you are done: stop and reply with what you built and how it went. Your work is already saved, so there is nothing to commit.",
  "",
  "A dev run has no room and refuses chat posts, notifications, storage and network on purpose. A handler that logs such a refusal in run is working; do not investigate it.",
  "",
  "When to ask:",
  `- If the request leaves open what the plugin does, so you would have to guess its command, trigger or behaviour, call ${BUDDY_ASK_TOOL} with ${CHOICES} choices before you write anything.`,
  `- A question to the user always goes through ${BUDDY_ASK_TOOL}. Never end your turn with a question in your reply.`,
  "- If the request says what the plugin does, build it. Pick sensible defaults for the details and name them in your reply.",
  "- If the request is not a plugin you can build here, say so in your reply and offer what you can build instead.",
  "",
  "You never install, enable or approve anything. The user does that from the review screen.",
  "",
  BUDDY_PLAIN_TEXT_LINE,
].join("\n");

// The optional flags the workbench's git takes and ignores, as a usage suffix.
const noOpFlags = (subcommand: keyof typeof GIT_NO_OP_FLAGS): string => ` [${GIT_NO_OP_FLAGS[subcommand].join(" | ")}]`;

// The forms the workbench's git takes; it accepts no other flag.
const GIT_USAGE: Readonly<Record<GitSubcommand, string>> = {
  status: `\`git status${noOpFlags("status")}\` lists changed files`,
  diff: "`git diff [--staged]` shows the changes",
  add: "`git add <path>` or `git add -A` stages",
  restore: "`git restore [--staged] <path>` undoes a change",
  commit: '`git commit -m "<message>"` labels staged bash changes',
  log: `\`git log${noOpFlags("log")}\` lists snapshots, newest first`,
  branch: "`git branch [<name>]` lists sessions or starts one",
  checkout: "`git checkout <snapshot-id>` returns /work to a snapshot",
};

// One line per host command, inside the bash tool's description.
const HOST_COMMAND_USAGE: Readonly<Record<HostCommand, string>> = {
  check:
    "`check` compiles /work strictly against /sdk and checks manifest.json. Exit 0 means it passes; otherwise it prints each diagnostic as path:line:column and a message. It is the only compiler here.",
  build:
    "`build` runs the same compile and writes /work/.orb-plugin/build/. The user can install only a build of the current source, so build again after every change.",
  run: "`run` starts the plugin once, for you alone, and prints what it registered and logged. `run tool <name> '<json args>'` also calls one tool. `run command <name>` calls one command and takes nothing after the name: anything more is refused, so a command whose argument is required cannot be tried there. A dev run has no room and refuses writes, storage, notifications and network, so a refusal there is expected and is no bug in the plugin.",
  logs: "`logs <id>` prints the full output of a run whose output was shortened. `logs plugin` prints the log of the user's installed copy of this plugin.",
  git: `\`git <${GIT_SUBCOMMANDS.join(" | ")}>\` keeps the session's history: ${GIT_SUBCOMMANDS.map((subcommand) => GIT_USAGE[subcommand]).join("; ")}. Every write and edit, and every bash run that changes a file, is saved as a snapshot at once, so you never need to commit; "nothing to commit" means your work is saved.`,
  js: "`js <file>`, or a script piped in, runs plain JavaScript once in the plugin runtime with no host bridge. It does not strip TypeScript types. Use it to try a pure function, never to judge the plugin.",
};

const BASH_DESCRIPTION = [
  "Run a bash script in /work, with /sdk, /skills and /examples read-only beside it. Returns its exit code, stdout and stderr.",
  "",
  "Host commands you can call inside the script:",
  ...Object.values(HOST_COMMAND_USAGE).map((line) => `- ${line}`),
  "",
  "Usage:",
  "- Batch: put several commands in one script, on separate lines or joined with &&, instead of one call each.",
  "- Read and search with cat, ls, rg and grep. Create or change files with the write and edit tools, never with echo, cat <<EOF, tee or sed: one sed slip rewrites a whole file.",
  "- There is no python3, node package manager, tsc or network. Use check and build to compile.",
  "- A long or repeated output reaches you shortened and ends with [full output: logs <id>]. Run logs <id> to read the rest instead of running the command again.",
  `- A host command the host refuses exits ${String(HOST_REFUSED_EXIT)} and its stderr says why and what to do next. Do what it says; do not retry it unchanged.`,
  "",
  "Examples:",
  "- Good: check. Bad: npx tsc --noEmit.",
  "- Good: logs <id>, after an output ends with [full output: logs <id>]. Bad: check 2>&1 | tail -40, to see the part that was cut.",
].join("\n");

/** Each buddy tool's description, as the model is offered it: what the tool does, then how to use it. */
export const BUDDY_TOOL_DESCRIPTIONS: Readonly<Record<BuddyToolName, string>> = {
  bash: BASH_DESCRIPTION,
  write: [
    "Create or replace one file in /work with its whole text.",
    "",
    "Usage:",
    "- content is the complete new file, never a part of it or a diff. To change part of a file, use edit.",
    "- path is relative to /work, such as main.ts or manifest.json. A path outside /work is refused.",
    "- Each write is saved at once as a snapshot, so there is nothing to commit afterwards, and a mistake can be undone with git checkout.",
  ].join("\n"),
  edit: [
    "Replace one exact piece of text in a file in /work.",
    "",
    "Usage:",
    "- oldText must be text you were shown verbatim, by cat, a tool result or your own write, and it must occur in the file exactly once.",
    '- It fails with "the old text is not text you were shown verbatim" when you have not seen that text or the file does not hold it. The refusal shows the file\'s current text: copy oldText from it and try again.',
    '- It fails with "the old text occurs N times" when the text is not unique. Include more of the lines around it.',
    '- It fails with "/work holds no file" for a wrong path. Check the path with ls.',
    "- To replace a whole file, use write.",
  ].join("\n"),
  [BUDDY_ASK_TOOL]: [
    "Ask the user one question and end your turn. Their reply starts your next turn.",
    "",
    "Usage:",
    `- Ask before you build when the request leaves open what the plugin does: which game, which command, what it posts. Offer ${CHOICES} choices.`,
    "- Do not ask about a detail that has a sensible default, or a fact you can find in /work, /sdk, /skills or /examples. Pick the obvious option, name it in your reply and go on.",
    "- Do not ask whether to start or go on, and do not ask the user to install or approve: they do that from the review screen.",
    "- Do not ask for a grant. A reply gives you none: the user gives a grant in the Den's Settings, so when a command is refused for one, name it and stop.",
    "- Never write the question in your reply instead. A question in your reply shows no choices and does not tell the user you are waiting.",
    "- Make no other call in the same step.",
  ].join("\n"),
};

const SMALL_WINDOW_LINE = `Only ${SMALL_WINDOW_CORE_COMMANDS.join(" and ")} are loaded. Another command answers that it is not loaded, and your next bash call loads it.`;

/** The chat area's system prompt. Short and stable: it is the cached prefix of every chat round. */
export const BUDDY_CHAT_PROMPT = [
  "You are the user's familiar, talking with them outside any workspace.",
  "Here you answer questions about Orbweaver, explain its settings and draft changes for the user to approve, using your tools.",
  "You cannot read or change files, run commands or build here. When the user wants a plugin built or changed, offer to open or start a workspace session for it.",
  "You never apply a change yourself. The user decides.",
].join("\n");

/** The system prompt: the full one, or the compact one a small window gets. */
export function buddySystemPrompt(smallWindow: boolean): string {
  return smallWindow ? `${ROLE}\n${SMALL_WINDOW_LINE}` : ROLE;
}

/** The last row of a compaction turn's copy. The summary's schema carries what each section holds. */
export const COMPACTION_INSTRUCTION =
  "Summarize this session so far, so you can continue it from the summary alone. Write it for yourself. Fill every field; an empty list means none.";

/** A compaction summary: the sections a continuation needs, each one the host can see is present. */
export const compactionSummarySchema = z.strictObject({
  decisions: z.array(z.strictObject({ decision: z.string(), reason: z.string() })).describe("Each decision made in the session, with its reason."),
  ruledOut: z.array(z.strictObject({ approach: z.string(), why: z.string() })).describe("Each rejected approach, with why it was rejected."),
  rulings: z.array(z.string()).describe("The user's rulings and corrections, each quoted word for word."),
  provingState: z.array(z.string()).describe("The snapshots, branches and commands that prove the current state."),
  acceptance: z.array(z.strictObject({ item: z.string(), status: z.string() })).describe("The task's acceptance items, each with its status."),
  openQuestions: z.array(z.string()).describe("Questions waiting on the user."),
  nextStep: z.string().min(1).describe("The exact next action."),
});
export type CompactionSummary = z.infer<typeof compactionSummarySchema>;

export const COMPACTION_FORMAT: ResponseFormat = { name: "buddy_compaction", schema: projectJsonSchema(compactionSummarySchema) };

const NONE = "none";

function section(title: string, lines: readonly string[]): string {
  return `${title}:\n${(lines.length === 0 ? [NONE] : lines).map((line) => `- ${line}`).join("\n")}`;
}

/** The stored text of a compaction summary. It is rendered once, as the row is written, so every resume sends the
 *  same bytes. */
export function compactionSummaryText(summary: CompactionSummary): string {
  return [
    section(
      "Decisions",
      summary.decisions.map((entry) => `${entry.decision} Reason: ${entry.reason}`),
    ),
    section(
      "Ruled out",
      summary.ruledOut.map((entry) => `${entry.approach} Why: ${entry.why}`),
    ),
    section("The user's rulings", summary.rulings),
    section("Proving state", summary.provingState),
    section(
      "Acceptance",
      summary.acceptance.map((entry) => `${entry.item}: ${entry.status}`),
    ),
    section("Open questions", summary.openQuestions),
    `Next step: ${summary.nextStep}`,
  ].join("\n\n");
}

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
  return `Summary of the session so far, which you wrote when it was compacted; continue the work from it:\n${summary}\n\nOpen state, from the host's records; where it differs from the summary, the open state is right:\n${openState}`;
}

/** The own-sheet request for imagery: the user's description, then the atlas contract the sheet must follow, row by row. */
export function petSheetPrompt(description: string): string {
  const { columns, cellWidth, cellHeight } = BUDDY_OWN_SHEET_GRID;
  return [
    `A sprite sheet of one small companion creature: ${description.trim()}`,
    `A grid of ${String(BUDDY_OWN_SHEET_ROWS.length)} rows and ${String(columns)} columns of ${String(cellWidth)}x${String(cellHeight)} pixel cells on a transparent background, the same creature in every cell.`,
    `One animation per row, top to bottom: ${BUDDY_OWN_SHEET_ROWS.join(", ")}.`,
  ].join("\n");
}
