// The unwired scans, run as lenses of `pnpm unwired all`: `scan` reports callable members no production code calls,
// `fields`, `params`, `unions` and `shapes` what is dead inside live code, `codes` the error and refusal codes nothing
// throws or no client branch names, `procedures` the tRPC procedures and HTTP routes no production code calls, `columns`
// the Drizzle columns production never reads or writes, `ports` the port members that hand-restate another member,
// `removed-keys` the removed contract keys a sender still writes, `coverage` the production code no test run
// executed, and the brand-flow lens, where a branded id widens to a plain string. Never in CI, never a gate. The door loads no TypeScript 6 module, so the CLI imports it: the port census
// and the lint rules' matcher load only inside the ports verb (D357).

export type { Restatement } from "../eslint/index.ts";
export type { Analysis, Bucket, Finding, MemberBucket } from "./engine/analyse.ts";
export { BUCKETS, MEMBER_BUCKETS } from "./engine/analyse.ts";
export { GRAPH_DUMP_FORMAT } from "./engine/dump.ts";
export { LINK_GAUGES } from "./engine/flows.ts";
export {
  COMPILER_CHANNEL,
  compilerStartOf,
  constituents,
  DEFAULT_LIBRARY,
  hasFlag,
  homeFiles,
  NativeWorld,
  propertiesNamed,
} from "./engine/native.ts";
export type { Ablation, GraphOptions, ProfileKind, Trace, WhyTarget } from "./engine/options.ts";
export { ABLATIONS, FRESH_BUILD, PROFILES, profileKinds } from "./engine/options.ts";
export type { PluginSources } from "./engine/plugin-surface.ts";
export { isPluginProduction, pluginAuthorWorlds, pluginSources, publishedSdkSources } from "./engine/plugin-surface.ts";
export { PROFILE_PHASES, profileLines } from "./engine/profile.ts";
export type { GraphSessionReport, LensCost, WithSession } from "./engine/session.ts";
export { armHeapSnapshot } from "./engine/watch.ts";
export { isProduction, packageWorlds } from "./engine/worlds.ts";
export type { PortCensus } from "./ports/census.ts";
export type { PortTarget, TargetKind } from "./ports/targets.ts";
export type { CensusReport, CensusShape, SiteClass } from "./questions/census.ts";
export { censusGraph, SITE_CLASSES } from "./questions/census.ts";
export type { Query, QueryAnswer } from "./questions/query.ts";
export { QUERIES, queryGraph } from "./questions/query.ts";
export type { RemovedKeysReport } from "./questions/removed-keys.ts";
export { removedKeysGraph } from "./questions/removed-keys.ts";
export type { TrialReport } from "./questions/trial.ts";
export { trialGraph } from "./questions/trial.ts";
export type { GraphVerification, Verdict, Verified } from "./questions/verify.ts";
export { VERDICTS, verifyGraph } from "./questions/verify.ts";
export { runUnwired } from "./run.ts";
export type { AllReport, GraphScan, LensName, LensReports } from "./scans/all.ts";
export { allGraph, LENSES } from "./scans/all.ts";
export { BRAND_FLOW_LENSES, BRAND_FLOW_OUT } from "./scans/brand-flow/run.ts";
export type { BrandEdgeReport } from "./scans/brand-flow/scan.ts";
export type { CodesReport } from "./scans/codes/codes.ts";
export type { ColumnsReport } from "./scans/columns/columns.ts";
export type { CssBucket, CssReport } from "./scans/css/css.ts";
export { CSS_BUCKETS } from "./scans/css/css.ts";
export type { DomBucket, DomReport, Unresolved, World } from "./scans/dom/dom.ts";
export { DOM_BUCKETS, WORLDS } from "./scans/dom/dom.ts";
export type { FieldsReport } from "./scans/fields/fields.ts";
export type { OptionalInventory } from "./scans/optional-pairs/optional-pairs.ts";
export type { ParamsReport } from "./scans/params/params.ts";
export type { ProceduresReport } from "./scans/procedures/procedures.ts";
export type { MemberScanReport } from "./scans/scan/members.ts";
export type { ShapesReport } from "./scans/shapes/shapes.ts";
export type { UnionsReport } from "./scans/unions/unions.ts";
