# den snap assert: a details pane may wait in bars only beside a named wait

Lane `den-snap-assert`, worktree `/home/inktomi/.local/share/opencode/worktree/4337ed/den-snap-assert`,
cut from `829e258576` (main `36c3f85cdc` at cut).

Item: **4447** — the Den's details pane can sit in skeletons with no familiar name after a hatch. The
product half landed before this lane (`41325cef36`, `dadd11c958`); this lane delivers the half 4447 still
owed: a snap-side assertion that reads the pane after a hatch and fails on a skeleton with no name.

## The premise in the brief is partly false

There is no Den or hatch snap drive case and no preset in `tooling/src/snap/**` (swept `ops/**`,
`contract/**`, and every sibling worktree). The only "hatch flow" snap had was stage seeding
(`--stage-connection`), which makes a row hatchable but never clicks Hatch. So the case is new, not an
extension of an existing one.

## What changed

- `tooling/src/snap/contract/actions.ts` — `Assertion` gains
  `{ kind: "named-wait"; selector: string; page: number }`, with the rule stated above the union.
- `tooling/src/snap/ops/arms/assert.ts` — the Assert arm gains `--expect-named-wait <selector>`
  (`required-value`, page-targetable), a run branch, and a help row. Seven flags, one queue.
- `tooling/src/snap/ops/named-wait.ts` — the page probe, in the same self-contained-closure form
  `ops/overflow.ts` uses because the tooling program is DOM-less.
- `tooling/src/snap/lib/named-wait.ts` — the pure verdict; the failure line is built here so the
  settle behaviour is testable without a browser.
- `tests/tooling/snap/ops/arms/named-wait.int.test.ts` — three states plus the NO-MATCH refusal.
- `tooling/src/snap/ops/cli-argv-audit-2026-09-03.md`, `.claude/skills/snap-driving/reference/flags.md`,
  `.claude/skills/snap-driving/SKILL.md` — the accepted-flag ledger and the two indexes name the flag.

### The rule

A matched region may show skeleton bars (`[data-slot="skeleton"]`) only when it also carries words that
name what is loading: visible non-empty text inside a rendered `role=status`/`role=alert`/`[aria-live]`
region, or a rendered heading (the settled subject's own name). No skeletons always passes (settled).
A selector that matches nothing is the arm's NO-MATCH refusal (exit 2), never a verdict, like every other
requirement about a matched element.

### The failure message

```
ASSERT named-wait <selector>: FAIL 2 skeleton bar(s) stand as the wait while nothing in this region says
what it waits for. The companion read starts when this pane mounts — after the hatch, after data-app-ready
was set — so a named loading line is the acceptable pre-settle state; a skeleton with no name is a silent
wait.
```

## Proof

**Red, held fixture of the reported shape** (status region with the bars, only the `aria-label` for a name):
run `den-snap-assert-1260368-2026-12-02T04-28-04-855Z`, exit 1, the FAIL line above
(`reports/lane-den-snap/red-fixture.log`).

**Green, same fixture with the wait said in words**: run `den-snap-assert-1261648-2026-12-02T04-28-08-871Z`,
exit 0, `PASS 2 skeleton bar(s) wait under a named status`.

**Green, the real tree after a hatch**: run `den-snap-assert-1367271-2026-12-02T04-37-44-371Z`, exit 0,
`ASSERT named-wait .shell-panel[data-panel-side="context"]: PASS settled — no skeleton bar stands as the
wait`, with the familiar's name heading in the pane (`reports/lane-den-snap/hatch-final.log`). Drive:
`--fresh --stage-connection ANTHROPIC_API_KEY --goto den`, hatch through the popup, wait for
`No session yet`, then assert the context pane. The run caught the SETTLED pane; the pending state is
proven by the held fixture, not by a live timing capture — a local companion read is too fast to catch
by luck.

The int test (`named-wait.int.test.ts`) is the durable red: named, silent, settled and hidden-only
fixtures, where the named and silent pair differ only by the status region's text node, so a PASS that
ignored words reds the silent arm and a FAIL on every bar reds the named arm. Bars are counted RENDERED,
so a hidden twin is not a wait; the hidden fixture pins that.

**The local engine cannot hatch a familiar.** `--stage-connection local` seeds the operator's vLLM, which
states no context window, and the hatch's buddy binding refuses it (`windowEstimated`,
`packages/server/src/domain/connection/verbs/bindings.ts:188-205`). That is the stage seed's gap, not a
product defect; the live proof used a hosted key instead. Anyone replaying this needs the same.

## Flagged, not changed

- `packages/client/src/features/buddy/components/den-context-tabs.tsx:75-98` — the Familiar tab's pending
  region (`data-slot="den-familiar-pending"`) shows bars named only by `aria-label`; no words are visible
  inside it. The PANE passes because the band's `den-line` (line 63) names the wait in words, which is the
  pane-scoped requirement 4447's Done-when states. But the file header (lines 5-8) and
  `tests/client/features/buddy/den.ct.tsx:511-517` read as if BOTH regions name the wait; only the band
  does. If the owner wants per-region words, that is a client fix plus a CT assertion, and the assertion
  here would be pointed at the Familiar tab instead of the pane.
- The live drive's screenshots and logs are under `reports/lane-den-snap/` (gitignored evidence).

## Floor

- `pnpm test:tools tests/tooling/snap` — 139 files, 996 passed, 3 failed. The three are pre-existing and
  reproduce on a clean worktree at main `1665e58957` with none of this lane's edits
  (`/tmp/opencode/den-snap-assert/base-red.log`): `stage-connection.int.test.ts` "the local engine seeds a
  row … can hatch the familiar" refuses on the same `windowEstimated` line above, and
  `persistence/stage-migrated-clone.int.test.ts` (2) inserts `users` without the `external_issuer` column
  its fixture baseline predates. Neither touches snap assertion code or this lane's files.
- `pnpm test:tools tests/tooling/snap/ops/arms/named-wait.int.test.ts` — 2 passed (settled, named, silent,
  hidden, NO-MATCH).
- `pnpm test:tools tests/tooling/snap/ops/cli-truth.suite.int.test.ts -t 'durable accepted-flag ledger'` —
  1 passed (the ledger row is required, `cli-truth.suite.int.test.ts` compares it to `snapFlagDescriptors()`).
- `pnpm test:tools tests/tooling/snap/ops/parse.test.ts tests/tooling/snap/ops/arms/registry.test.ts` —
  31 passed.
- `pnpm typecheck tsconfig.node.json` — exit 0.
- `pnpm exec biome check <changed> --diagnostic-level=error` — clean.
- `pnpm lint:eslint:changed` — exit 0.

Stage and session released with `pnpm snap --stage-down` (`band 0: tore down stage …`). No product code was
changed.
