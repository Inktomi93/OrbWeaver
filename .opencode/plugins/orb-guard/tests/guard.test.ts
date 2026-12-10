// The guard's rules, driven directly: a lane's git write in main, a chained cd, and the REPL script hazards the
// shell hook cannot see. Each refusal is asserted with the rule that fired, and every new rule carries a
// false-positive control beside it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyScript } from "../../../../.claude/marketplace/plugins/orb-guard/hooks/repl.ts";
import type { Ctx } from "../../../../.claude/marketplace/plugins/orb-guard/hooks/rules.ts";
import { classify } from "../../../../.claude/marketplace/plugins/orb-guard/hooks/rules.ts";

const main: Ctx = { background: false, timeout: 1, inMain: true };
const lane: Ctx = { agentId: "lane-1", background: false, timeout: 1 };

function rule(command: string, ctx: Ctx): string | null {
  const v = classify(command, ctx);
  return v.kind === "deny" || v.kind === "ask" ? v.rule : null;
}

test("a lane merge, commit or reset in main is refused with the worktree form named", () => {
  for (const verb of ["merge origin/main", "commit -am x", "reset --hard HEAD~1"]) {
    const v = classify(`git ${verb}`, { ...lane, inMain: true });
    assert.equal(v.kind, "deny");
    assert.equal(v.kind === "deny" ? v.rule : null, "lane-git-main");
    assert.match(v.kind === "deny" ? v.reason : "", /worktree root/);
  }
});

test("the same commands in the lane worktree, and the orchestrator in main, still run", () => {
  assert.equal(rule("git commit -am x", { ...lane, inMain: false }), null);
  assert.equal(rule("git merge origin/main", { ...lane, inMain: false }), null);
  assert.equal(rule("git reset --hard HEAD~1", { ...lane, inMain: false }), null);
  assert.equal(rule("git commit -am x", main), null);
  assert.equal(rule("git merge origin/main", main), null);
});

test("git clean -f is refused and git reset --hard asks the main session", () => {
  for (const command of ["git clean -fd", "git clean --force", "git -C /repo/wt clean -xdf"]) {
    assert.equal(rule(command, main), "git-clean");
    assert.equal(rule(command, { ...lane, inMain: false }), "git-clean");
  }
  const reset = classify("git reset --hard HEAD~1", main);
  assert.equal(reset.kind, "ask");
  assert.equal(reset.kind === "ask" ? reset.rule : null, "git-reset-hard");
  // The controls: a dry run, a soft reset, and a lane's reset in its own worktree all run.
  assert.equal(rule("git clean -n", main), null);
  assert.equal(rule("git clean -fn", main), null);
  assert.equal(rule("git reset --soft HEAD~1", main), null);
  assert.equal(rule("git reset --hard HEAD", { ...lane, inMain: false }), null);
});

test("a lane reaches main through git -C and is refused there", () => {
  const worktree: Ctx = { ...lane, inMain: false, cwd: "/repo/wt", mainRoot: "/repo/main" };
  for (const command of ["git -C /repo/main commit -am x", "git -C ../main commit -am x", "git --git-dir /repo/main/.git commit -am x"]) {
    const v = classify(command, worktree);
    assert.equal(v.kind, "deny");
    assert.equal(v.kind === "deny" ? v.rule : null, "lane-git-main");
  }
  // The controls: its own worktree by -C, and main through the orchestrator.
  assert.equal(rule("git -C /repo/wt commit -am x", worktree), null);
  assert.equal(rule("git -C /repo/main commit -am x", { ...worktree, agentId: undefined }), null);
});

test("a chained cd in the main session is refused and names git -C and env -C", () => {
  for (const command of ["cd /tmp && pwd", "pwd; cd /tmp", "cd /tmp", "pushd /tmp", "popd"]) {
    const v = classify(command, main);
    assert.equal(v.kind, "deny");
    assert.equal(v.kind === "deny" ? v.rule : null, "cd-shell");
    assert.match(v.kind === "deny" ? v.reason : "", /git -C <abs path>/);
  }
});

test("a plain git -C and a subshell cd still run", () => {
  assert.equal(rule("git -C /abs/worktree status --short", main), null);
  assert.equal(rule("env -C /abs/worktree pwd", main), null);
  assert.equal(rule("echo $(cd /tmp && pwd)", main), null);
  assert.equal(rule("bash -c 'cd /tmp && pwd'", main), null);
  // A lane's own shell keeps the lane skill's rule, not this one.
  assert.equal(rule("cd /tmp && pwd", { ...lane, inMain: false }), null);
});

test("the sqlite refusal names the copy-then-read-only route", () => {
  const v = classify('sqlite3 /repo/data/live.db "select 1"', main);
  assert.equal(v.kind, "ask");
  assert.match(v.kind === "ask" ? v.reason : "", /db-wal/);
  assert.match(v.kind === "ask" ? v.reason : "", /-readonly/);
});

test("a REPL .cwd, a cd inside $, and eval are refused with the next form", () => {
  const cwd = classifyScript("await $.cwd('/worktree')", {});
  assert.equal(cwd.kind, "deny");
  assert.equal(cwd.kind === "deny" ? cwd.rule : null, "repl-cwd");
  assert.match(cwd.kind === "deny" ? cwd.reason : "", /git -C/);

  const cd = classifyScript("const r = await $`cd /tmp && ls`", {});
  assert.equal(cd.kind, "deny");
  assert.equal(cd.kind === "deny" ? cd.rule : null, "repl-cd");

  const evalCall = classifyScript('eval("git commit -am x")', {});
  assert.equal(evalCall.kind, "deny");
  assert.equal(evalCall.kind === "deny" ? evalCall.rule : null, "repl-eval");

  // The control: `eval` in a string or a comment is text, not a call.
  assert.equal(classifyScript('const note = "eval(1)";\n// eval(2)\nconst x = 1', {}).kind, "pass");
});

test("git add -A is denied for a lane and only a note for the main session", () => {
  const code = "await $`git add -A`";
  const laneVerdict = classifyScript(code, { agentId: "lane-1" });
  assert.equal(laneVerdict.kind, "deny");
  assert.match(laneVerdict.kind === "deny" ? laneVerdict.reason : "", /git add <paths>/);

  const mainVerdict = classifyScript(code, {});
  assert.equal(mainVerdict.kind, "pass");
  assert.equal(mainVerdict.notes.length, 1);

  // The control: staging by pathspec is untouched.
  assert.equal(classifyScript("await $`git add src/app.ts`", {}).kind, "pass");
});

test("a REPL commit after a check with no exit-code read is refused", () => {
  const bad = "const r = await $`pnpm test foo`;\nawait $`git commit -m x`;";
  const v = classifyScript(bad, {});
  assert.equal(v.kind, "deny");
  assert.equal(v.kind === "deny" ? v.rule : null, "repl-unchecked-commit");
  assert.match(v.kind === "deny" ? v.reason : "", /exitCode/);

  // The control: reading the exit code between them, and a commit with no check before it, both run.
  const guarded = "const r = await $`pnpm test foo`;\nif (r.exitCode !== 0) throw new Error(r.text);\nawait $`git commit -m x`;";
  assert.equal(classifyScript(guarded, {}).kind, "pass");
  assert.equal(classifyScript("await $`git commit -m x`", {}).kind, "pass");
});
