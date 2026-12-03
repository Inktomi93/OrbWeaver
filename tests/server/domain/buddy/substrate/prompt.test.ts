// @subject packages/server/src/domain/buddy/substrate/prompt.ts
// The ask tool's description is the model's only statement of what the call does (D370): the call holds the turn, its
// answer is the call's result, and the same build continues. A description that ends the turn teaches the old shape.
// The chat prompt and the rendered compaction row are the other fixed copy a model reads; their bytes are pinned here
// so a stray edit cannot ship silently.
import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import { expect, test } from "@orb/testkit/node";
import type { CompactionSummary } from "#server/domain/buddy/substrate/prompt.ts";
import { BUDDY_CHAT_PROMPT, BUDDY_TOOL_DESCRIPTIONS, compactionSummaryText } from "#server/domain/buddy/substrate/prompt.ts";

const SUMMARY: CompactionSummary = {
  decisions: [{ decision: "keep the parser", reason: "it is small" }],
  ruledOut: [{ approach: "a regex", why: "it nests" }],
  rulings: ["ship it", "keep the name"],
  provingState: ["check passes"],
  acceptance: [{ item: "the plugin builds", status: "done" }],
  openQuestions: ["which port?"],
  nextStep: "run build",
};

test("the ask tool's description tells the model the call holds the turn and returns the answer", () => {
  const description = BUDDY_TOOL_DESCRIPTIONS[BUDDY_ASK_TOOL];
  expect(description).toContain("holds your turn");
  expect(description).toContain("returns their answer as its result");
  expect(description).toContain("same build continues");
  expect(description).not.toContain("end your turn");
  expect(description).not.toContain("next turn");
});

test("the chat prompt is the four stable lines the chat area sends", () => {
  expect(BUDDY_CHAT_PROMPT).toBe(
    [
      "You are the user's familiar, talking with them outside any workspace.",
      "Here you answer questions about Orbweaver, explain its settings and draft changes for the user to approve, using your tools.",
      "You cannot read or change files, run commands or build here. When the user wants a plugin built or changed, offer to open or start a workspace session for it.",
      "You never apply a change yourself. The user decides.",
    ].join("\n"),
  );
});

test("a compaction summary renders one stable row, and an empty section reads none", () => {
  expect(compactionSummaryText(SUMMARY)).toBe(
    [
      "Decisions:\n- keep the parser Reason: it is small",
      "Ruled out:\n- a regex Why: it nests",
      "The user's rulings:\n- ship it\n- keep the name",
      "Proving state:\n- check passes",
      "Acceptance:\n- the plugin builds: done",
      "Open questions:\n- which port?",
      "Next step: run build",
    ].join("\n\n"),
  );
  expect(compactionSummaryText({ ...SUMMARY, decisions: [], ruledOut: [], rulings: [], provingState: [], acceptance: [], openQuestions: [] })).toContain(
    "Decisions:\n- none",
  );
});
