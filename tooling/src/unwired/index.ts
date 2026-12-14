// The unwired scans: `pnpm unwired` reports callable members no production code calls, its
// `fields`, `params`, `unions` and `shapes` verbs what is dead inside live code, `codes` the error and refusal codes nothing
// throws or no client branch names, `procedures` the tRPC procedures and HTTP routes no production code calls, `columns`
// the Drizzle columns production never reads or writes, `ports` the port members that hand-restate another member,
// `removed-keys` the removed contract keys a sender still writes, `coverage` the production code no test run
// executed, and the brand-flow lens, run by `pnpm brand-flow`, where a branded id widens to a plain string. Never in CI, never a gate. The door loads no TypeScript 6 module, so the CLI imports it: the port census
// and the lint rules' matcher load only inside the ports verb (D357).

export type { Restatement } from "../eslint/index.ts";
export type { RankedSite } from "./brand-flow/report.ts";
export { rank, renderReport } from "./brand-flow/report.ts";
export { BRAND_FLOW_LENSES, BRAND_FLOW_OUT, runBrandFlow, writeBrandFlow } from "./brand-flow/run.ts";
export type { BrandEdgeReport, BrandFlowReport } from "./brand-flow/scan.ts";
export type { Analysis, Bucket, Finding, MemberBucket } from "./graph/analyse.ts";
export { BUCKETS, MEMBER_BUCKETS } from "./graph/analyse.ts";
export type { CensusReport, CensusShape, SiteClass } from "./graph/census.ts";
export { SITE_CLASSES } from "./graph/census.ts";
export type { CodesReport } from "./graph/codes.ts";
export type { ColumnsReport } from "./graph/columns.ts";
export type { CssBucket, CssReport } from "./graph/css.ts";
export { CSS_BUCKETS } from "./graph/css.ts";
export type { DomBucket, DomReport, Unresolved, World } from "./graph/dom.ts";
export { DOM_BUCKETS, WORLDS } from "./graph/dom.ts";
export { GRAPH_DUMP_FORMAT } from "./graph/dump.ts";
export type { FieldsReport } from "./graph/fields.ts";
export type { MemberScanReport } from "./graph/members.ts";
export type { OptionalInventory } from "./graph/optional-pairs.ts";
export type { Ablation, GraphOptions, ProfileKind, Trace, WhyTarget } from "./graph/options.ts";
export { ABLATIONS, FRESH_BUILD, PROFILES, profileKinds } from "./graph/options.ts";
export type { ParamsReport } from "./graph/params.ts";
export type { ProceduresReport } from "./graph/procedures.ts";
export { PROFILE_PHASES, profileLines } from "./graph/profile.ts";
export type { Query, QueryAnswer } from "./graph/query.ts";
export { QUERIES } from "./graph/query.ts";
export type { RemovedKeysReport } from "./graph/removed-keys.ts";
export type { AllReport, GraphScan, GraphSessionReport, GraphVerification, LensCost, LensName, LensReports, WithSession } from "./graph/scan.ts";
export {
  allGraph,
  censusGraph,
  codesGraph,
  columnsGraph,
  cssGraph,
  domGraph,
  fieldsGraph,
  LENSES,
  memberScanGraph,
  optionalPairsGraph,
  paramsGraph,
  proceduresGraph,
  queryGraph,
  removedKeysGraph,
  scanGraph,
  shapesGraph,
  trialGraph,
  unionsGraph,
  verifyGraph,
} from "./graph/scan.ts";
export type { ShapesReport } from "./graph/shapes.ts";
export type { TrialReport } from "./graph/trial.ts";
export type { UnionsReport } from "./graph/unions.ts";
export type { Verdict, Verified } from "./graph/verify.ts";
export { VERDICTS } from "./graph/verify.ts";
export { armHeapSnapshot } from "./graph/watch.ts";
export {
  COMPILER_CHANNEL,
  compilerStartOf,
  constituents,
  DEFAULT_LIBRARY,
  hasFlag,
  homeFiles,
  NativeWorld,
  propertiesNamed,
} from "./native.ts";
export type { PluginSources } from "./plugin-surface.ts";
export { isPluginProduction, pluginAuthorWorlds, pluginSources, publishedSdkSources } from "./plugin-surface.ts";
export type { PortCensus } from "./port-census.ts";
export type { PortTarget, TargetKind } from "./port-targets.ts";
export { runUnwired } from "./run.ts";
export { isProduction, packageWorlds } from "./worlds.ts";
