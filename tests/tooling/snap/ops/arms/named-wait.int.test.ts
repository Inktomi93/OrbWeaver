// THE NAMED-WAIT ASSERTION: a region may show skeleton bars only beside words that name what it waits
// for. A settled region carries no bars; a pre-settle region may carry shape-matched bars ONLY under a
// live region's words or the settled subject's own name.
//
// THE SHAPE IT REFUSES is the Den's post-hatch details pane from the owner's snapshot: the pane mounts
// AFTER the hatch (so after `data-app-ready`), its companion read starts then, and the wait was a stack of
// grey bars with the familiar's name nowhere on screen. The read settles LATE, never not at all, so a
// pre-settle state is legal — a SILENT one is not. The failing line says that settle behaviour, because a
// reader who sees the assertion red has to know which of the two facts they are looking at.
//
// @instrument-proof: the named and silent fixtures differ ONLY by the status region's text node, so a
// PASS that ignored words reds the silent arm, and a FAIL that fired on every bar reds the named arm.
// The settled fixture (no bars) is the third state, and a selector matching nothing is a NO-MATCH refusal
// like every other requirement about a MATCHED element (#1343's contract, not a second one).

import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "@orb/tooling/floor/cli/exit-contract";
import { scaledBudget } from "../../../_load-budget.ts";

const BROWSER_TIMEOUT_MS = scaledBudget(60_000);
const QUIET = ["--text", "--no-shot", "--no-deadcss", "--no-failure-evidence"];
const PANE_SELECTOR = "[data-panel-side=context]";

/** The shell's details pane, as a static mock: every arm below measures this one landmark. The min height
 *  is the mock's, not the app's: a zero-box pane is outside the rendered population and would refuse. */
function pane(body: string): string {
  return `<!doctype html><html data-app-ready="settled"><body>
<aside class="shell-panel" data-panel-side="context" style="min-height:120px">${body}</aside>
</body></html>`;
}

const SETTLED = pane("<h2>Moss</h2><p>Quiet and kind.</p>");

/** The pre-settle state the fix installs: shape-matched bars beside the wait in words, in a live region. */
const NAMED_WAIT = pane(
  '<div role="status" aria-label="Loading your familiar"><p>Loading your familiar…</p><span data-slot="skeleton"></span><span data-slot="skeleton"></span></div>',
);

/** The shape the snapshot reported: the same bars under a status region whose only name is its aria-label,
 *  so nothing on screen says what the person is waiting for. */
const SILENT_WAIT = pane(
  '<div role="status" aria-label="Loading your familiar"><p></p><span data-slot="skeleton"></span><span data-slot="skeleton"></span></div>',
);

/** Bars the person cannot see are not a wait: the same silent region, hidden, is settled on screen. */
const HIDDEN_WAIT = pane(
  '<div role="status" aria-label="Loading your familiar" style="display:none"><span data-slot="skeleton"></span><span data-slot="skeleton"></span></div>',
);

test("--expect-named-wait passes a settled pane and a named wait, and reds a silent one with the settle behaviour", {
  timeout: 4 * BROWSER_TIMEOUT_MS,
}, async ({ plantedTree, runCli }) => {
  const root = await plantedTree({ "settled.html": SETTLED, "named.html": NAMED_WAIT, "silent.html": SILENT_WAIT, "hidden.html": HIDDEN_WAIT });
  const argv = (page: string): string[] => ["--file", `${root}/${page}`, ...QUIET, "--expect-visible", PANE_SELECTOR, "--expect-named-wait", PANE_SELECTOR];

  // THE SETTLED STATE: the name landed, nothing stands in for it.
  const settled = await runCli("snap", argv("settled.html"), { timeoutMs: BROWSER_TIMEOUT_MS });
  expect(settled.stdout).toContain(`ASSERT named-wait ${PANE_SELECTOR}: PASS settled`);
  await expect(settled).toExitWith(EXIT.clean);

  // THE ACCEPTABLE PRE-SETTLE STATE: bars, and the wait said in words.
  const named = await runCli("snap", argv("named.html"), { timeoutMs: BROWSER_TIMEOUT_MS });
  expect(named.stdout).toContain(`ASSERT named-wait ${PANE_SELECTOR}: PASS 2 skeleton bar(s) wait under a named status`);
  await expect(named).toExitWith(EXIT.clean);

  // BARS THE PERSON CANNOT SEE ARE NOT A WAIT: the silent region hidden is nothing on screen.
  const hidden = await runCli("snap", argv("hidden.html"), { timeoutMs: BROWSER_TIMEOUT_MS });
  expect(hidden.stdout).toContain(`ASSERT named-wait ${PANE_SELECTOR}: PASS settled`);
  await expect(hidden).toExitWith(EXIT.clean);

  // THE FINDING: the same region, the same bars, the words gone. The pane's read starts when it mounts —
  // after the hatch, after data-app-ready — so this is a silent wait, not an early reading.
  const silent = await runCli("snap", argv("silent.html"), { timeoutMs: BROWSER_TIMEOUT_MS });
  expect(silent.stdout).toContain(`ASSERT named-wait ${PANE_SELECTOR}: FAIL 2 skeleton bar(s)`);
  expect(silent.stdout).toContain("The companion read starts when this pane mounts — after the hatch, after data-app-ready was set");
  expect(silent.stdout).toContain("a named loading line is the acceptable pre-settle state; a skeleton with no name is a silent wait");
  await expect(silent).toExitWith(EXIT.violations);
});

test("--expect-named-wait on a selector that matches nothing is the arm's NO-MATCH refusal, never a verdict", {
  timeout: 2 * BROWSER_TIMEOUT_MS,
}, async ({ plantedTree, runCli }) => {
  const root = await plantedTree({ "silent.html": SILENT_WAIT });
  const refused = await runCli("snap", ["--file", `${root}/silent.html`, ...QUIET, "--expect-named-wait", "[data-panel-side=none]"]);
  expect(refused.stdout).toContain("ASSERT named-wait [data-panel-side=none]: NO-MATCH");
  await expect(refused).toExitWith(EXIT.toolError);
});
