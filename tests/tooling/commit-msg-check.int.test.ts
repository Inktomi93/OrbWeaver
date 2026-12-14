// The commit-message check (scripts/commit-msg-check.sh) run on a message file, as the commit-msg hook runs it: a revert
// names its reason in the body, and a subject that marks the commit unfinished is refused.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, plantFile, test } from "@orb/testkit/tooling";

const SCRIPT_REL = "scripts/commit-msg-check.sh";
const TRAILER = "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>";
const REVERTED = "This reverts commit 314d47e991a112d76d3a7f4f0366661342e65c1c.";
const REASON = "The migration ran before its table existed, so the boot refused the database.";
const ACCEPTED = 0;
const REFUSED = 1;

const checked = (repoRoot: string, scratch: string, lines: readonly string[]): number | null =>
  spawnSync("bash", [join(repoRoot, SCRIPT_REL), plantFile(scratch, "COMMIT_EDITMSG", `${lines.join("\n")}\n`)], { encoding: "utf8" }).status;

test.for([
  { name: "a git revert with only the reverted commit", lines: ['Revert "chore(db): add the buddy migrations"', "", REVERTED, "", TRAILER], status: REFUSED },
  {
    name: "a git revert that names its reason",
    lines: ['Revert "chore(db): add the buddy migrations"', "", REVERTED, "", REASON, "", TRAILER],
    status: ACCEPTED,
  },
  {
    name: "a revert-typed commit with only trailers",
    lines: ["revert(kit): keep the macro message out of the door", "", "Refs: 4164", "", TRAILER],
    status: REFUSED,
  },
  {
    name: "a revert-typed commit that names its reason",
    lines: ["revert(kit): keep the macro message out of the door", "", REASON, "", TRAILER],
    status: ACCEPTED,
  },
])("$name", ({ lines, status }, { repoRoot, scratch }) => {
  expect(checked(repoRoot, scratch, lines)).toBe(status);
});

test.for([
  { name: "a subject marked work in progress", header: "refactor(tooling): codes runs on the reference graph (work in progress)", status: REFUSED },
  { name: "a subject marked WIP", header: "test(inference): test-tree cut-over WIP", status: REFUSED },
  { name: "a wip scope", header: "chore(wip): checkpoint the proof rework", status: REFUSED },
  { name: "a finished subject", header: "refactor(tooling): codes runs on the reference graph", status: ACCEPTED },
  { name: "a subject whose word only holds the letters", header: "fix(chat): a swipe keeps the reply", status: ACCEPTED },
])("$name", ({ header, status }, { repoRoot, scratch }) => {
  expect(checked(repoRoot, scratch, [header, "", TRAILER])).toBe(status);
});
