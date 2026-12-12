// @subject packages/contracts/src/inference/provider-schema.ts
// A provider row a plugin authors refuses a feature key this build does not know, at any depth: a misspelt key inside
// a nested block (the sleep pair, the concurrency caps, the embed batch) is refused with its path instead of dropped,
// so the author learns of it at upload. The stored-row read of the same row stays tolerant.
import { authoredProviderDefSchema, DIALECT, storedProviderDefSchema, WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const ROUTE = { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] } as const;
const ROW = { id: "acme", label: "Acme", auth: "endpoint", catalog: "url", metered: false } as const;

const NESTED_BLOCKS = [
  { block: "sleep", valid: { isSleepingPath: "/is_sleeping", wakePath: "/wake_up" }, unknownKey: "sleepKey" },
  { block: "concurrency", valid: { embed: 2 }, unknownKey: "embeds" },
  { block: "embedBatch", valid: { maxTokens: 1000 }, unknownKey: "maxToken" },
] as const;

const SPELLINGS = [
  { spelling: "flat", row: (features: object): object => ({ ...ROW, ...ROUTE, features }) },
  { spelling: "routed", row: (features: object): object => ({ ...ROW, features, routes: [ROUTE] }) },
] as const;

test.for(NESTED_BLOCKS.flatMap((block) => SPELLINGS.map((spelling) => ({ ...block, ...spelling }))))(
  "an authored $spelling row refuses an unknown key inside its $block block, and the stored read keeps it",
  ({ block, valid, unknownKey, row }) => {
    expect(authoredProviderDefSchema.safeParse(row({ [block]: valid })).success).toBe(true);
    const planted = row({ [block]: { ...valid, [unknownKey]: "x" } });
    const refused = authoredProviderDefSchema.safeParse(planted);
    expect(refused.success).toBe(false);
    expect(refused.error?.issues.map((issue) => issue.code)).toEqual(["unrecognized_keys"]);
    expect(storedProviderDefSchema.safeParse(planted).success).toBe(true);
  },
);
