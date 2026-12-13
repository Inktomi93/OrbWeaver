// The `snap-design-audit-v1` artifact's one schema: `ops/arms/design-audit.ts` parses its report through it
// before writing, and every reader parses the file through it again. Every object is strict, so a field the
// walker starts emitting fails the writer until it is named here, and a reader never sees a key nobody
// declared. Each sub-schema is locked to the production type its writer holds (`z.ZodType<T>` requires the
// parsed output to be assignable to `T`), so a new required field on that type fails `tsc` here.
import { z } from "zod";
import { THEME_RESOLUTION_SOURCES } from "../../floor/appearance/appearance.ts";
import type { BrowserEnvironmentEvidence } from "../../floor/browser/browser-environment.ts";
import { HOVER_CAPABILITIES, POINTER_CAPABILITIES } from "../../floor/browser/browser-environment.ts";
import { PREFERRED_COLOR_SCHEMES } from "../../floor/browser/browser-media.ts";
import type { EvidenceGap } from "../../floor/verdict/evidence.ts";
import type {
  BackdropRefusal,
  CensusCapAccountingInput,
  CensusReachInput,
  DocumentFrameInput,
  DomPopulation,
  ObscuredScanInput,
  PopulationAccounting,
  PopulationRuleVerdict,
  RelationalCensusAccountingInput,
  RulePopulationAccounting,
  ShellStateSnapshot,
  SubjectAccountingInput,
  SurfaceStateAccounting,
  ThemeRenderInput,
} from "../../ui-audit/index.ts";
import {
  CENSUS_CAP_FAMILIES,
  DESIGN_AUDIT_RULE_IDS,
  DESIGN_AUDIT_SEVERITIES,
  DRIVE_STATE_SPACE,
  OBSCURED_UNASKABLE_REASONS,
  RULE_ORIGINS,
} from "../../ui-audit/index.ts";
import type { SnapAnalyzerProblem } from "../contract/analyzer.ts";
import { SNAP_ANALYZER_PROBLEM_KINDS } from "../contract/analyzer.ts";
import type { SelectorProof } from "../ops/design-audit-walk.ts";

/** The artifact's `contract` field and its registered `schema`. */
export const DESIGN_AUDIT_REPORT_CONTRACT = "snap-design-audit-v1";

const severitySchema = z.enum(DESIGN_AUDIT_SEVERITIES);
const tallySchema = z.record(z.string(), z.number()).readonly();
const subjectListsSchema = z.record(z.string(), z.array(z.string()).readonly()).readonly();
const viewportSchema = z.strictObject({ width: z.number(), height: z.number() });

// `Finding` is a union correlating each rule with its own severities, which a flat object schema cannot
// state; the rule and severity vocabularies are each closed here, and the checkers own the pairing.
const findingSchema = z.strictObject({
  rule: z.literal(DESIGN_AUDIT_RULE_IDS),
  severity: severitySchema,
  selector: z.string(),
  value: z.string(),
  message: z.string(),
  origin: z.enum(RULE_ORIGINS),
  representatives: z.array(z.string()).readonly().optional(),
  population: z.strictObject({ affected: z.number(), judged: z.number(), capped: z.number() }).optional(),
});

const gapSchema: z.ZodType<EvidenceGap> = z.strictObject({ evidence: z.string(), detail: z.string() });

const rulePopulationSchema: z.ZodType<RulePopulationAccounting> = z.strictObject({
  candidates: z.number(),
  judged: z.number(),
  affected: z.number(),
  populations: z.number(),
  emitted: z.number(),
  withheld: tallySchema,
  excluded: tallySchema,
  collapsed: tallySchema,
  carried: tallySchema.exactOptional(),
  withheldSubjects: subjectListsSchema.exactOptional(),
});

const populationAccountingSchema: z.ZodType<PopulationAccounting> = z.partialRecord(z.literal(DESIGN_AUDIT_RULE_IDS), rulePopulationSchema);

const censusAccountingSchema: z.ZodType<RelationalCensusAccountingInput> = z.strictObject({
  candidates: z.number(),
  judged: z.number(),
  withheld: tallySchema,
  excluded: tallySchema,
  carried: tallySchema.exactOptional(),
  withheldSubjects: subjectListsSchema.exactOptional(),
});

const surfaceStateSchema: z.ZodType<SurfaceStateAccounting> = z.strictObject({
  panelList: censusAccountingSchema,
  panelContext: censusAccountingSchema,
  drive: censusAccountingSchema,
});

const subjectAccountingSchema: z.ZodType<SubjectAccountingInput> = z.strictObject({
  observed: z.number(),
  settled: z.number(),
  stabilized: z.boolean(),
  settleMutations: z.number(),
  walked: z.number(),
  renderedSubjects: z.number(),
  retainedHiddenSubjects: z.number(),
  skipped: z.strictObject({ documentHead: z.number(), devChrome: z.number() }),
  inaccessible: z.number(),
  final: z.number(),
  added: z.number(),
  detached: z.number(),
  walkMutations: z.number(),
});

const domPopulationSchema: z.ZodType<DomPopulation> = z.strictObject({
  duringWalk: z.number(),
  settled: z.number(),
  stabilized: z.boolean(),
  accounting: subjectAccountingSchema,
});

const censusReachSchema: z.ZodType<CensusReachInput> = z.strictObject({
  offered: z.number(),
  onScreen: z.number(),
  revealed: z.number(),
  revealScrolls: z.number(),
  skippedOffViewport: z.number(),
  recentred: z.number(),
  frameTruncated: z.number(),
  scrollersRestored: z.number(),
  revealBudget: z.number(),
  budgetExhausted: z.boolean(),
});

const censusCapsSchema: z.ZodType<CensusCapAccountingInput> = z.partialRecord(
  z.enum(CENSUS_CAP_FAMILIES),
  z.strictObject({ cap: z.number(), dropped: z.number() }),
);

const documentFrameSchema: z.ZodType<DocumentFrameInput> = z.strictObject({
  viewportWidth: z.number(),
  contentWidth: z.number(),
  viewportHeight: z.number(),
  contentHeight: z.number(),
  tolerancePx: z.number(),
  carriers: z.strictObject({
    total: z.number(),
    worst: z
      .array(z.strictObject({ selector: z.string(), clientWidth: z.number(), scrollWidth: z.number(), spillPx: z.number(), pastViewportPx: z.number() }))
      .readonly(),
  }),
});

const obscuredSubjectSchema = z.strictObject({
  selector: z.string(),
  reason: z.enum(OBSCURED_UNASKABLE_REASONS),
  centre: z.strictObject({ x: z.number(), y: z.number() }),
  rect: z.strictObject({ left: z.number(), top: z.number(), right: z.number(), bottom: z.number() }),
  interactive: z.boolean(),
  text: z.string(),
});
// Locks the subject row to the one `ObscuredScanInput` declares.
const obscuredSubjectsSchema: z.ZodType<NonNullable<ObscuredScanInput["subjects"]>> = z.array(obscuredSubjectSchema).readonly();

const backdropRefusalSchema: z.ZodType<BackdropRefusal> = z.strictObject({ selector: z.string(), reason: z.string() });

const hoverPassSchema = z.strictObject({
  outcome: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("ran") }),
    z.strictObject({ kind: z.literal("not-applicable"), reason: z.string() }),
    z.strictObject({ kind: z.literal("broke"), reason: z.string() }),
  ]),
  wallMs: z.number(),
  subjectsForced: z.number(),
  forceFailedGroups: z.number(),
  forceFailures: z.array(z.string()).readonly(),
  label: z.string(),
});

const shellStateSchema: z.ZodType<ShellStateSnapshot> = z.strictObject({
  section: z.string().nullable(),
  panels: z.array(z.strictObject({ side: z.string().nullable(), mode: z.string().nullable(), available: z.boolean().nullable() })),
  chatOpen: z.boolean(),
});

const themeRenderSchema: z.ZodType<ThemeRenderInput> = z.strictObject({
  rootDataTheme: z.string().nullable(),
  shellScope: z.strictObject({ present: z.boolean(), inlineBackground: z.string().nullable(), colorScheme: z.string().nullable() }),
  subjectSources: z.strictObject({ default: z.number(), seed: z.number(), custom: z.number(), unknown: z.number() }),
  subjectPolarities: z.strictObject({ light: z.number(), dark: z.number(), mixed: z.number(), unknown: z.number() }),
});

const themeEvidenceSchema = z.strictObject({
  request: z.string().nullable(),
  applied: z.boolean().nullable(),
  resolution: z
    .strictObject({ request: z.string(), id: z.string().nullable(), name: z.string().nullable(), source: z.enum(THEME_RESOLUTION_SOURCES) })
    .nullable(),
  rendered: themeRenderSchema.nullable(),
});

const environmentRequestFields = {
  device: z.string().nullable(),
  viewport: viewportSchema,
  colorScheme: z.enum(PREFERRED_COLOR_SCHEMES).nullable(),
  reducedMotion: z.boolean(),
  contrast: z.enum(["more", "no-preference"]).nullable(),
  reducedTransparency: z.boolean(),
};

const environmentSchema: z.ZodType<BrowserEnvironmentEvidence> = z.strictObject({
  requested: z.strictObject(environmentRequestFields),
  applied: z.strictObject({
    ...environmentRequestFields,
    screen: viewportSchema,
    userAgent: z.string().nullable(),
    deviceScaleFactor: z.number(),
    isMobile: z.boolean(),
    hasTouch: z.boolean(),
  }),
  actual: z.strictObject({
    device: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("named"), name: z.string() }),
      z.strictObject({ kind: z.literal("desktop") }),
      z.strictObject({ kind: z.literal("unmatched") }),
    ]),
    viewport: viewportSchema.nullable(),
    innerViewport: viewportSchema,
    screen: viewportSchema,
    userAgent: z.string(),
    deviceScaleFactor: z.number(),
    maxTouchPoints: z.number(),
    hasTouch: z.boolean(),
    pointer: z.enum(POINTER_CAPABILITIES),
    hover: z.enum(HOVER_CAPABILITIES),
    colorScheme: z.enum([...PREFERRED_COLOR_SCHEMES, "mixed", "no-preference"]),
    reducedMotion: z.boolean(),
    contrast: z.enum(["more", "less", "mixed", "no-preference"]),
    reducedTransparency: z.boolean(),
    isMobile: z.boolean().nullable(),
  }),
  mismatches: z.array(z.string()).readonly(),
});

const selectorProofSchema: z.ZodType<SelectorProof> = z.strictObject({ selector: z.string(), matches: z.number() });

const populationRuleVerdictSchema: z.ZodType<PopulationRuleVerdict> = z.strictObject({ rule: z.string(), verdict: z.enum(["complete", "no-verdict"]) });

const problemSchema: z.ZodType<SnapAnalyzerProblem> = z.strictObject({
  arm: z.literal("design-audit"),
  kind: z.enum(SNAP_ANALYZER_PROBLEM_KINDS),
  metric: z.string(),
  subject: z.string(),
  observed: z.string(),
  threshold: z.string(),
  detail: z.string(),
});

/** `complete`, or the gap with a `verdict` discriminator in front of it. */
const channelVerdictSchema = z.union([z.literal("complete"), z.strictObject({ verdict: z.literal("NO VERDICT"), evidence: z.string(), detail: z.string() })]);

export const designAuditReportSchema = z.strictObject({
  contract: z.literal(DESIGN_AUDIT_REPORT_CONTRACT),
  route: z.string(),
  url: z.string(),
  viewport: viewportSchema,
  device: z.string().nullable(),
  browserEnvironment: environmentSchema.nullable(),
  // The drive queue is a tagged union of every action kind the argv grammar spells; each row is a record
  // of JSON values the queue's own parser already validated.
  actions: z.array(z.record(z.string(), z.unknown())),
  actionsFailed: z.number(),
  navError: z.string().nullable(),
  failOn: severitySchema,
  findings: z.array(findingSchema),
  counts: z.record(severitySchema, z.number()),
  pixelSampledBackdrops: z.number(),
  backdropRefusals: z.array(backdropRefusalSchema).readonly(),
  censusReach: censusReachSchema.nullable(),
  obscuredRecentred: z.number(),
  obscuredUnaskable: obscuredSubjectsSchema,
  hoverPass: hoverPassSchema.nullable(),
  populationAccounting: populationAccountingSchema,
  populationRuleVerdicts: z.array(populationRuleVerdictSchema).readonly(),
  censusCaps: censusCapsSchema.nullable(),
  documentFrame: documentFrameSchema.nullable(),
  viewportFrameVerdict: channelVerdictSchema,
  censusCapVerdict: channelVerdictSchema,
  populationVerdict: channelVerdictSchema,
  hoverVerdict: channelVerdictSchema,
  forceVerdict: channelVerdictSchema,
  instrumentPageErrorVerdict: channelVerdictSchema,
  evidenceGaps: z.array(gapSchema).readonly(),
  terminalGap: gapSchema.nullable(),
  themeEvidence: themeEvidenceSchema,
  domPopulation: domPopulationSchema.nullable(),
  shellState: shellStateSchema.nullable(),
  surfaceStateAccounting: surfaceStateSchema.nullable(),
  drive: z.enum(DRIVE_STATE_SPACE),
  selectorProof: z.array(selectorProofSchema).readonly(),
  selectorsUnproven: z.number(),
  problems: z.array(problemSchema).readonly(),
});

export type DesignAuditReport = z.infer<typeof designAuditReportSchema>;

/** A filed design-audit report, parsed whole. Throws the schema's own issue list on a file that is not one. */
export function parseDesignAuditReport(text: string): DesignAuditReport {
  return designAuditReportSchema.parse(JSON.parse(text));
}
