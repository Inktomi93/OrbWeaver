---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: test-foundation
---

# Direct tests for the unwired helper modules

## What

The unwired helper modules urls, selectors, routes, css, spellings, patterns, pprof, doors, parse-reads, list-methods, forgotten-exports, classify and the unwired cli have no direct case on their own failure mode.

## Why

A helper covered only through a whole scan can break in a way the scan suites never plant, and the failure then reads as a scan defect.

## Done when

Each listed module has a direct case on its own failure mode, or the report names the scan suite case that fails when that module's behaviour breaks.

## Evidence

Each module was broken in place, one at a time: its entry returned nothing, or its key or argument was cut. Then `pnpm test:tools tests/tooling/unwired tests/tooling/brand-flow --bail=1` ran, with the walk cost suite excluded where a cost case failed first. The case that fails for each break:

| Module | Break | Failing case |
| - | - | - |
| `engine/urls.ts` | `requestsFrom` finds no request | `procedures.int.test.ts`: a route is called by a platform request, a URL attribute or a URL builder's call, matched by method and path |
| `engine/selectors.ts` | `valueSelectors` reads no sheet | `graph-variants.int.test.ts`: an unused stamped value names its selectors; a selector of an undeclared value is stale |
| `engine/routes.ts` | `RouteParams.fileOf` reports no parameter | `graph-route-params.int.test.ts`: a route segment no handler reads is reported; a read by literal, by constant or whole reads it |
| `scans/css/css.ts` | the compiled class reads are dropped | `graph-css.int.test.ts`: each kind of read keeps its property; an unread one and a script-named one are reported |
| `engine/spellings.ts` | `fileSpellingsOf` records nothing | `graph-queries.int.test.ts`: a registry site whose file declares no such name, or whose op its owner domain does not spell, is stale |
| `scans/dom/patterns.ts` | `holds` matches nothing | `graph-dom.int.test.ts`: a name is followed through a call's returns, a mapped table's field and a Map's get |
| `engine/pprof.ts` | the wanted sample type is read one off | `graph-trial.int.test.ts`: pnpm unwired graph-trial --profile takes several kinds and writes each beside its report |
| `ports/doors.ts` | `doorsOf` finds no door | `port-census.int.test.ts`: the port census reads an ES module's imports with the import condition |
| `engine/parse-reads.ts` | `parsedColumns` reads no column | `columns.int.test.ts`: a zod parse of a row reads the columns its output names and no other |
| `engine/list-methods.ts` | `methodCallOf` finds no call | `graph-flows.int.test.ts`: a member a narrower slot type drops reaches only the slot its own value reaches |
| `ports/forgotten-exports.ts` | `forgottenDoorExports` finds none | `port-census.int.test.ts`: a handle-carrying type reports ruled only when it resolves to an op the ledger names |
| `engine/classify.ts` | `siteKey` drops the position | `graph-trial.int.test.ts`: a compile-clean candidate whose name a product string spells is confirmed-literal, an unloaded JSON key only annotates |
| `cli.ts` | argv is sliced one word late | `run.int.test.ts`: the case whose `pnpm unwired all` run writes the member scan's report |
