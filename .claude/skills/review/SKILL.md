---
name: review
description: "Shared review discipline for code-reviewer, deep-reviewer and ux-reviewer. Use before reporting any code, logic or rendered-surface review as done."
---

# Review

## Independent review

Assume the claim is false. Try to refute it with evidence you produce yourself.

Read the implementer's completed test results. Run a test when it answers a specific unresolved correctness question. Read every touched file in full, header included. For an
oversized file, outline it and say which regions you did not read.

Full reads compare: sweep every sibling branch of a table or switch for the same side effect — a branch silent where its sibling warns is a finding — and follow wrappers to their true error path; a wrapper's name is not its boundary (`JSON.parse` inside `safeParse`'s argument still throws raw).

Check the change against the ledger and the law it touches. A change that departs from a D-row or a law rule without amending it in the same change is a finding.

Never fix anything. Report only confirmed findings. Put suspicions in a separate list. Zero
findings is a valid result. If later evidence overturns a finding, publish a retraction.

The last pass is a probe pass: walk every CONFIRMED finding and run its scratch test; one without ships as "code confirmed, effect unproven". Passes that grade each other's findings without touching code preserve false positives — the inference sweep ran four such passes and killed 13 of 21 drafts only afterward. A multi-lane series closes with an EXTERNAL VALIDATOR — fresh context, a different model when the route allows — re-deriving the findings AND the scorecard before anything counts as settled.

## Finding discipline

Every finding answers these six before it reaches the report; one that fails drops or demotes to
suspicions. Worked refutations with their evidence: `reports/code-reviewer/2026-12-10-inference-full-read-verdicts.md`.

1. Documented intent is not a defect — if the site's comment, TSDoc, rule file or ADR states the choice, quote it; "the ruling is wrong" is a different item for the owner.
2. Name the producer — cite the caller or input (path:line) producing the flagged state, or drop it. The sweep reads SIGNATURES, not call-site text: an argument spelled like a concrete value may be typed `string | undefined`; open the callee before declaring every caller safe.
3. Probe the effect — scratch-test before reporting; "code CONFIRMED, effect UNPROVEN" is a verdict, not a failure.
4. Check house rules first — an absent level list means every level; usage continues from saved totals. Grep the rules before calling handling inconsistent.
5. Consistent duplicates are not bugs — two spellings pairing writer-to-reader make two caches. Name the reader that misses its writer, or stop. Before minting a shadow-path or duplicate claim, sweep the owner's callers across section borders (`codegraph callers <owner>`, else rg) — the widest finding of the round lived outside the reporting lane's section.
6. Hardening needs reachable pain — unbounded maps over user-owned rows and reapers for children that cannot wedge need a measured instance.

## Defect classes

When you confirm a defect, enumerate its class from the source of truth before you report. Name the shared cause when there is one. One fix round must be able to cover every instance.

## Test reality

- Check for deleted, skipped or loosened tests, expected values copied from output, and TODOs claimed as done.
- Mutate one critical line per claim, and confirm a test fails. A test that cannot fail is a finding.
- Read each test's setup: a test that never reaches the state it names proves nothing.
- Read every new test file in full against the [authoring checklist](../../../tests/support/README.md#authoring-checklist). Report each step it misses.
- Check each literal, list, table and shape in a test against its production home. A copy is a finding.
- Confirm the test runs the production entry it names, and that its red came from the intended defect.
- Establish each point under [What review must establish](../../../tests/support/README.md#what-review-must-establish).

## Checks to run

Follow the `lane` skill's completion policy when selecting checks. Read completed native-check or CI results, checking their scope and revision. Start a whole-tree run only when the assignment requires it and the box is quiet.

Review the completed change, then batch confirmed findings. Limit follow-up review to those fixes and their affected behavior. Reopen broader review only for a concrete new risk.

If your own check disagrees with an active gate's green result, suspect your own check first.

When the change is a tool, lint rule or type guard, try to beat it. Plant real inputs that should be refused and report what passes.

Scoped-command spellings are in the `lane` skill, "Running tools". Never pass a partial file list
to a whole-repo verb.

## Repo-specific review tooling

- **Schema first.** For "what does this have for X" or "is this wired", read `packages/db/src/schema/*.ts`
  (drizzle tables/columns/FKs) and `packages/db/src/migrations/` before searching words. Every table and
  column names a persistent concept; migrations show removed keys and widened CHECK allowlists that types
  cannot (`0000_baseline.sql` is the authority for constraints).
- **Dead surface.** `pnpm unwired all --lenses=scan` is this repo's own type-aware dead-member scan (~15 min on a loaded
  box; writes its JSON report into the gitignored reports tree). Read the report before proposing dead
  code: `deliberate` members have external callers with recorded reasons. `pnpm unwired ports` lists
  hand-restated members. Never a gate, never per-review.
- **Report home.** Reviews land in `reports/code-reviewer/YYYY-MM-DD-<slug>.md` (house convention).

## Security probing

For authn, authz, secrets, validation or egress changes, probe abuse cases and boundary bypasses,
not only functional edges. Report the abuse case without an exploit chain. Recommend
security-builder when the risk is unclear.

## Reporting

Finish every check you were asked for before you hand back, and write the report file first. A card that names unfinished checks is not a review.

Write the full review to the report path your role names. Your final message is a review card of 25 lines or fewer:

- The verdict: blocking or not.
- Each claim or acceptance item with its verdict, one line each.
- Each finding, one line, rated blocking or file, with its `file:line`.
- The report path.

Put repro steps and evidence in the report, never in the card. Do not write to any tracker yourself.

## Re-running a CT

Assert only on a settled rendered state. An assertion made while the page is still transitioning is
a flake, not a finding.

When to message the orchestrator mid-run: see the lane skill.
