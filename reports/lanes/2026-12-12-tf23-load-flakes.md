# tf23: test items that turn merge floors red under load

## Survey

- codegraph: `codegraph_callers readCorpusFreshness` and `assertCorpusFresh` (no callers listed; the index lagged the new
  names, ast-grep found the two test call sites), `codegraph_impact policyRoom` (sdk-room's own room only; the imagery
  `policyRoom` is a different definition).
- ast-grep `-l ts` and `-l tsx` over tests, scripts and tooling: `readCorpusFreshness($$$)` 2 call sites (both in the
  freshness test); `expect.poll(() => $X.held.size)` 0 left after the edit; `KEYED_ARRAYS[$K]` in server src 0 left.

## 5355 (P2) corpus case

- Premise refuted. The committed corpus holds `embed_generations` and all 67 migrations (`sqlite3 ... .tables`, `select count(*) from
  __drizzle_migrations`), and `corpus-fixture-freshness.int.test.ts` already refuses a capture that lags the chain or whose
  schema differs. The case failed here with a 503 on `plugin.setEnabled`, not `chat.send`: `plugin activation failed: provider
  "plugin:corpus-ledger/text" is already bound to a different definition for this installer`.
- Cause: commit 3ba7400b7b made `providerDefinitionKey` hash `stableStringify` (sorted keys) instead of `JSON.stringify`. The committed
  corpus (published at e5e0732e11, before 3ba7400b7b) stored the plugin provider row under the old hash
  (`65692e91...`); a resumed corpus root runs no boot repair, and production's `rehashProviderDefinitionsOnBoot` is what fixes the
  same drift on a real database. Republished: the row now hashes `bdd7a910...`.
- Fix: republished `tests/support/node/corpus-data` (README procedure; `corpus.json` and `replay.json` came out byte-identical, the
  db and one asset changed). `readCorpusFreshness` now returns `staleDefinitions`, the count `rehashProviderDefinitionsOnBoot` would move
  on a copy, and `assertCorpusFresh` refuses a nonzero count.
- Evidence: `corpus-server.int.test.ts` red before (503), green after; freshness gate planted controls: a full-chain capture with
  `DROP TABLE embed_generations` fails with drift `table embed_generations` (control capture on the chain is clean), and a planted
  plugin provider row under a stale hash fails with count 1. The new check run against the old committed db: "Corpus capture is stale: 2
  stored provider definition hashes differ" (red proof); against the republished db: clean. Corpus suites on the new corpus:
  corpus-server, corpus-fixture, corpus-plugin, corpus-fixture-freshness, corpus-fixture-schema, corpus-publication,
  corpus-determinism: 7 files, 22 tests pass.
- Not done: other boot data repairs (handoff offer, prose slot, tool wire names, ...) are not read by the freshness check. None
  has work to do on the committed corpus today (the corpus cases pass); a new one that does will fail the corpus cases the same way.

## Flakes

- 5348 (`turn-fault-outcome` physical cancellation): `expect.poll(() => fixture.held.size).toBe(1)` waits 1 s (vitest default)
  for the SDK stand-in child's hold receipt on stderr; the child is a real spawned process, 0.5 to 2 s under load. Fix: `sdkRoom`
  policy rooms gain `whenHeld(count)`, resolved by the receipt and close events that already maintain `held`. Used in
  `turn-fault-outcome` (2 sites) and `managed-compaction` (3 sites, same pattern).
- 5350 (`process-runtime-continuations` call limit): the poll waited 1 s for 1024 sequential guest-to-app bridge calls (three
  process hops each) to reach the parent's call limit. Fix: the case holds the guest's own `log` frame that names the refusal on the
  plugin edge (`holdNext`), awaits `reached`, releases it, then reads the log. No poll; bounded by the case's 30 s timeout.
  Passes alone in about 3.3 s now (the poll limit was never the case's cost, the flood is).
- 5328 (`current-document-scope`): the case drove six admitted sweeps by advancing the clock inside a 1 s `expect.poll`. Fix: `startJobs:
  false` and `root.runAdmittedWorkload(id, signal)` per sweep, the pattern `portability-routes` and the import suites use; the end state
  is asserted as six `succeeded` rows. The base-commit failure did not reproduce at load 15 (1.6 to 1.8 s), so the red was not
  reproduced here; the cause is the 1 s poll over real indexing work.
- 5330 (`model-cache-kernel` shared worker alone): `expect.poll` with the 1 s default over the record file while a worker thread boots.
  The unhandled `worker stopped (closed)` came from the held embed, queued embed and query being left pending when the poll threw, then
  rejecting at root disposal. Fix: `recorded(line)` in the suite's `scripted` waits on `fs.watch` change events of the record file (watcher
  created before the first read, so no write is missed); the case joins its calls in a `finally` after releasing the hold. The sibling
  `hold:start` poll (10 s budget) uses the same signal.
- 5352 and 5341: measured, not cut. `performance.now()` marks around `installMacroGuest` in a probe copy: the first enable of a
  root takes 1.2 to 2.3 s (`setGrant`, the watchdog and broker processes start under the permission model and load their TypeScript, then
  a QuickJS Worker), the second guest on the same root 0.4 to 0.5 s, install 13 to 40 ms, room 0.35 to 0.9 s. Two guests plus the
  room is 2.1 to 3.8 s alone at load 15 against the 5 s default budget, and the cases under `installer-authority` run 1.7 to 3.8 s. No
  test-side cut exists: the cost is the production host's process start, and the root is per case. Fix: `slow` tag on the guest-booting cases
  (`turn-plugin-macros` 2 cases, `installer-authority` 3 cases), which the authoring checklist item 17 and the testkit persistence-tier
  section prescribe. This is the fork below.

## 5356

- shiki (`tests/ui/markdown/shiki-plugin.dom.test.ts`): `supportsLanguage` false for five inherited names, and `highlight("constructor")`
  delivers plain tokens (control: `typescript` delivers more than one token). Red against `git show 4b51e1f698^:...shiki-plugin.ts`:
  both cases fail (the second by timeout, since the old code swallows the load error).
- rpg merge (`tests/server/domain/rpg/substrate/merge.test.ts`, `#server/...` alias): own-key `constructor` array replaces whole at the
  top level and under a correlated actor element, with a keyed `quests` control. Red against `git show a21af85980^:...merge.ts`: both
  fail (TypeError in `mergeKeyedArray`).
- glyph maps (`tests/client/features/rpg/lib/glyphs.dom.test.ts`): stored icon names (5 inherited names), an item named `constructor`,
  a type named `constructor`, a condition named `constructor` beside a real keyword, plus a control. Red against `git show
  4b51e1f698^:...glyphs.ts`: 7 of 8 fail, the control passes. The name path only reaches `constructor`, because names are lowercased and
  stripped to `[a-z0-9-]` first; the stored-icon path reads the name as written.
- Den (`DenRoomPicker` null clear): no test. The sweep replaced `isRoomChoice(value)` (dropped null and non-rooms) by `value === null`
  with `SelectOption<RoomChoice>` typing every other value; the two read identically for every value the Select can emit, and no
  rendered action clears a Base UI single select (no `Select.Clear` in `packages/ui/src/primitives/select/select.tsx`), so a CT cannot drive a null and a
  case would have no red. It is not an own-key read either. Left out, not faked; `5356` is not closed by this lane.

## Checks

- Ten sequential runs at `--maxWorkers=4` of the nine touched files (64 tests) under box load 17 to 33: first pass 7 of 10, the three
  reds were my own new freshness cases timing out at 5 s (each migrates the full chain twice; 1 s alone), so they lost the control
  capture and gained the `slow` tag; second pass 10 of 10 green. None of the seven flaky files failed in either pass.
- `pnpm lint:eslint:changed`: 20 files, exit 0. Scoped biome over the touched test directories: exit 0.
- `pnpm typecheck tsconfig.node.json tsconfig.tests-dom.json`: exit 0. `pnpm depcruise` whole tree: first run 2 violations (the two new
  suites entering `rpg/substrate/merge.ts` and `rpg/lib/glyphs.ts` past a door), fixed with one `TEST_CONSTANT_HOMES` line and one
  `PACKAGE_TEST_REACHES` line, each with its reason (the documented lists, as the settings merge test is listed); second run clean.
  `pnpm test:tools tests/tooling/native-config-paths.test.ts tests/tooling/native-package-test-mirror.test.ts`: 44 pass.

## Forks and deferrals

- 5352/5341 `slow` tag versus "never raise a budget": `slow` is a 30 s timeout. I took it because the checklist and testkit README
  prescribe it for guest-booting cases and 5341 names it; 5352's "cut it or share the booted host" has no test-side answer (one
  root per case, process start in production). Default stands unless the orchestrator wants a production seam (a shared watchdog, or a
  node compile cache for the broker), which is a design call outside a test lane.
- Siblings left on a 10 s explicit poll budget: `room-document-search-fingerprint-rewrite` and `disabled-member-documents` use the same
  clock-tick sweep poll as 5328; they carry named budgets and were not in the brief.
- Other `expect.poll` sites on plugin guests in `process-runtime-continuations` case 1 (and others) remain; only the named case was changed.
