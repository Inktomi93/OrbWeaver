// The unwired scans, run as lenses of `pnpm unwired all`: `scan` reports callable members no production code calls,
// `fields`, `params`, `unions` and `shapes` what is dead inside live code, `codes` the error and refusal codes nothing
// throws or no client branch names, `procedures` the tRPC procedures and HTTP routes no production code calls, `columns`
// the Drizzle columns production never reads or writes, `ports` the port members that hand-restate another member,
// `removed-keys` the removed contract keys a sender still writes, `coverage` the production code no test run
// executed, and the brand-flow lens, where a branded id widens to a plain string. Never in CI, never a gate. The door loads no TypeScript 6 module, so the CLI imports it: the port census
// and the lint rules' matcher load only inside the ports verb (D357).

export type { Restatement } from "../eslint/index.ts";
export { SHOWCASE_BUNDLES } from "../floor/shared-facts/plugin-surface.ts";
export { convertBrowserRun, convertNodeRun, istanbulOf } from "./coverage/convert.ts";
export { COVERAGE_RUN_DIR, INCOMPLETE_RUN, runCoverage } from "./coverage/coverage.ts";
export { UNEXECUTED_KINDS } from "./coverage/kinds.ts";
export type { IstanbulMap } from "./coverage/merge.ts";
export { diskHead, isProductionSource, istanbulMapSchema, mergeCoverage, PRODUCTION_COVERAGE_SCOPE } from "./coverage/merge.ts";
export type { Analysis, Bucket, Finding, MemberBucket } from "./engine/analyse.ts";
export { BUCKETS, MEMBER_BUCKETS, OUTSIDE_NOTES } from "./engine/analyse.ts";
export type { SendDestination } from "./engine/boundaries.ts";
export { MODEL_READS, NESTED_READS } from "./engine/boundaries.ts";
export { openGraphWorld } from "./engine/build.ts";
export { CompilerWatch } from "./engine/compiler-watch.ts";
export { ROW_COUNTS, rowTablesOf, takeRowTally } from "./engine/drizzle-rows.ts";
export { GRAPH_DUMP_FORMAT, readDump } from "./engine/dump.ts";
export type { Verdict as SortVerdict } from "./engine/field-sort.ts";
export { VERDICTS as SORT_VERDICTS } from "./engine/field-sort.ts";
export { LINK_GAUGES } from "./engine/flows.ts";
export { DRIZZLE_PACKAGE } from "./engine/library-names.ts";
export type { FileType, HitKind, HitScope } from "./engine/literal-hits.ts";
export { HIT_KINDS, HIT_SCOPES, hitsReport, literalStageOf, rowsEvidence, runHits, searchLiterals } from "./engine/literal-hits.ts";
export type { CompilerEnding, CompilerStart } from "./engine/native.ts";
export {
  COMPILER_CHANNEL,
  COMPILER_ENDING_CHANNEL,
  compilerEndingOf,
  compilerStartOf,
  constituents,
  DEFAULT_LIBRARY,
  eachDescendant,
  Flight,
  hasFlag,
  homeFiles,
  NativeWorld,
  propertiesNamed,
  returnsOf,
  WalkOverflow,
  walkNodes,
} from "./engine/native.ts";
export { CHASE_STOPPED, providerReach, sendChase } from "./engine/open-sends.ts";
export type { Ablation, GraphOptions, ProfileKind, Trace, WhyTarget } from "./engine/options.ts";
export { ABLATIONS, FRESH_BUILD, HEARTBEAT_MS, PROFILES, profileKinds } from "./engine/options.ts";
export { PassSpans } from "./engine/pass-watch.ts";
export type { PluginSources } from "./engine/plugin-surface.ts";
export { isPluginProduction, pluginAuthorWorlds, pluginSources, publishedSdkSources } from "./engine/plugin-surface.ts";
export type { MemoryPeaks, NodeHeapProfile } from "./engine/profile.ts";
export { GraphProfile, PROFILE_PHASES, profileLines } from "./engine/profile.ts";
export { allOf, answer, Resolver } from "./engine/resolve.ts";
export { loadRoots } from "./engine/roots.ts";
export type { GraphSessionReport, LensCost, WithSession } from "./engine/session.ts";
export { productReader, SNAP_SOURCE } from "./engine/state.ts";
export { requestsIn } from "./engine/urls.ts";
export { DEPTH_CAP, HOP_BUDGET, TRACE_COUNTS } from "./engine/values.ts";
export {
  armHeapSnapshot,
  HEAP_HIGH_WARNING,
  MEMORY_AT_FAILURE,
  OFF_HEAP_WARNING,
  OPEN_PASSES,
  RunWatch,
  STALL_INTERVALS,
  STALL_WARNING,
  WATCH,
} from "./engine/watch.ts";
export { isProduction, MERGED_CONFIG, packageWorlds, WORLDS_APART } from "./engine/worlds.ts";
export type { ConsumerReport, CoverRun } from "./ledger/covers.ts";
export { excusedNothing, staleCovers } from "./ledger/covers.ts";
export { spelledMembers, topLevelDeclarations } from "./ledger/declared-names.ts";
export { judgeBatch, judgeRows, parseBatch } from "./ledger/judge.ts";
export type { CoverEntry, Ledger, LedgerEntry, RowEntry, RowScan, RunRecord, Seen } from "./ledger/ledger.ts";
export {
  distinctKey,
  distinctPairs,
  EVERY_SCAN,
  isCoverEntry,
  isRowEntry,
  judgedCount,
  LEDGER_FILE,
  lostJudgements,
  readLedger,
  recordRun,
  review,
  seenAt,
  splitRows,
  writeLedger,
} from "./ledger/ledger.ts";
export { runJudge } from "./ledger/verbs.ts";
export type { PortCensus } from "./ports/census.ts";
export { loadedPortCensus } from "./ports/load.ts";
export type { PortTarget, TargetKind } from "./ports/targets.ts";
export type { CensusReport, CensusShape, SiteClass } from "./questions/census.ts";
export { censusGraph, SITE_CLASSES } from "./questions/census.ts";
export { readAppliedTree, readDryRun } from "./questions/edit-trial.ts";
export type { Query, QueryAnswer } from "./questions/query.ts";
export { QUERIES, queryGraph } from "./questions/query.ts";
export { readCodemodKeys } from "./questions/reconcile.ts";
export type { RemovedKeysReport } from "./questions/removed-keys.ts";
export { NO_DESTINATION, NO_KEY_POSITION, OUTSIDE_PROGRAM, removedKeysGraph } from "./questions/removed-keys.ts";
export type { PlannedSite, SitesAsk, SitesReport } from "./questions/site-plan.ts";
export { coupledSitesGraph, sitesGraph } from "./questions/site-plan.ts";
export type { TrialReport } from "./questions/trial.ts";
export { BLIND_SHAPES, TRIAL_BUCKETS, TRIAL_NO_VERDICT, TRIAL_VERDICTS, trialGraph } from "./questions/trial.ts";
export type { GraphVerification, Verdict, Verified } from "./questions/verify.ts";
export { VERDICTS, verifyGraph } from "./questions/verify.ts";
export { checkWorldsWatched, OPTIONS_PROBE_STEP } from "./questions/worlds-check.ts";
export { runUnwired } from "./run.ts";
export type { AllReport, GraphScan, LensName, LensReports } from "./scans/all.ts";
export { allGraph, LENSES } from "./scans/all.ts";
export { BRAND_FLOW_LENSES, BRAND_FLOW_OUT } from "./scans/brand-flow/run.ts";
export type { BrandEdgeReport } from "./scans/brand-flow/scan.ts";
export type { CodesReport } from "./scans/codes/codes.ts";
export type { ColumnsReport } from "./scans/columns/columns.ts";
export type { CssBucket, CssReport } from "./scans/css/css.ts";
export { CSS_BUCKETS, OWNER_CSS_SURFACE } from "./scans/css/css.ts";
export type { DomBucket, DomReport, Unresolved, World } from "./scans/dom/dom.ts";
export { ASK_KINDS, DOM_BUCKETS, HELD_PASSES, WORLDS } from "./scans/dom/dom.ts";
export type { FieldsReport } from "./scans/fields/fields.ts";
export type { OptionalInventory } from "./scans/optional-pairs/optional-pairs.ts";
export type { ParamsReport } from "./scans/params/params.ts";
export type { ProceduresReport } from "./scans/procedures/procedures.ts";
export { outsideCallers } from "./scans/procedures/procedures.ts";
export type { MemberScanReport } from "./scans/scan/members.ts";
export { EXACT_LIMIT } from "./scans/shapes/back-edges.ts";
export type { ShapesReport } from "./scans/shapes/shapes.ts";
export type { UnionsReport } from "./scans/unions/unions.ts";
