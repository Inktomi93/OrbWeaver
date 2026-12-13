// The parts of `biome.json` and of Biome's `--reporter=json` payload the tooling tests read. Biome has no reader of its own
// for either, and `biome.json` is generated from `tooling/src/biome-config/policy.config.ts`. Every object is loose: a
// test that rewrites the config and plants it must keep the keys it never reads.
import { z } from "zod";

// A rule is a bare level or an object carrying its level and options.
const ruleSettingSchema = z.union([z.string(), z.looseObject({ level: z.string().optional() })]);

const conventionSchema = z.looseObject({
  formats: z.array(z.string()).optional(),
  match: z.string().optional(),
  selector: z.looseObject({ kind: z.string().optional(), modifiers: z.array(z.string()).optional(), scope: z.string().optional() }).optional(),
});

const namingRuleSchema = z.union([
  z.string(),
  z.looseObject({ level: z.string().optional(), options: z.looseObject({ conventions: z.array(conventionSchema).optional() }).optional() }),
]);

const restrictedGlobalsRuleSchema = z.union([
  z.string(),
  z.looseObject({ level: z.string().optional(), options: z.looseObject({ deniedGlobals: z.record(z.string(), z.string()).optional() }).optional() }),
]);

const linterSchema = z.looseObject({
  rules: z
    .looseObject({
      performance: z.looseObject({ noAwaitInLoops: ruleSettingSchema.optional(), useTopLevelRegex: ruleSettingSchema.optional() }).optional(),
      style: z.looseObject({ noRestrictedGlobals: restrictedGlobalsRuleSchema.optional(), useNamingConvention: namingRuleSchema.optional() }).optional(),
      suspicious: z.looseObject({ noFocusedTests: ruleSettingSchema.optional(), noSkippedTests: ruleSettingSchema.optional() }).optional(),
    })
    .optional(),
});

const biomeConfigSchema = z.looseObject({
  files: z.looseObject({ includes: z.array(z.string()).optional() }).optional(),
  linter: linterSchema.optional(),
  overrides: z.array(z.looseObject({ includes: z.array(z.string()).optional(), linter: linterSchema.optional() })).optional(),
});

export type BiomeConfig = z.infer<typeof biomeConfigSchema>;
export type NamingConvention = z.infer<typeof conventionSchema>;
export type NamingRule = Exclude<z.infer<typeof namingRuleSchema>, string>;

/** The config from its text, with every key it carries. */
export function parseBiomeConfig(text: string): BiomeConfig {
  return biomeConfigSchema.parse(JSON.parse(text));
}

const diagnosticSchema = z.looseObject({
  category: z.string().optional(),
  message: z.string().optional(),
  location: z.looseObject({ path: z.string().optional(), start: z.looseObject({ line: z.number().optional() }).optional() }).optional(),
});

const biomeReportSchema = z.looseObject({
  // `summary.unchanged` is how many files Biome read: the receipt behind each zero a case reports.
  summary: z.looseObject({ unchanged: z.number().optional(), skipped: z.number().optional(), diagnosticsNotPrinted: z.number().optional() }),
  diagnostics: z.array(diagnosticSchema),
});

export type BiomeReport = z.infer<typeof biomeReportSchema>;

/** The report from the stdout of `biome ... --reporter=json`. */
export function parseBiomeReport(stdout: string): BiomeReport {
  return biomeReportSchema.parse(JSON.parse(stdout));
}
