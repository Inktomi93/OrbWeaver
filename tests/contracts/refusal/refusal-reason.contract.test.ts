// Entry: `isRefusalReason` and `REFUSAL_REASONS` through `@orb/contracts/refusal`, the door the client reads a tRPC
// error's `data.reason` through. Layer: contracts. Red: a guard that admits any string, or a reason vocabulary the contracts
// declare that the registry leaves out (a client branch on it would read null), fails a case below.
import { ASSET_UPLOAD_REFUSAL_CODES } from "@orb/contracts/assets";
import { AUTOMATION_RULE_REFUSAL_CODE, ruleRefusalReason } from "@orb/contracts/automation";
import { PROVIDER_FAILURE_REASON_PREFIX } from "@orb/contracts/chat";
import { EXTRACTION_OP_CODES } from "@orb/contracts/extraction";
import { IP_CERTIFICATE_REFUSALS, RELAY_BINARY_REFUSALS, SHARE_REFUSALS } from "@orb/contracts/identity";
import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import { PLUGIN_UI_HOST_CALL_CODES } from "@orb/contracts/plugin";
import { isRefusalReason, REFUSAL_REASONS } from "@orb/contracts/refusal";
import { WORKLOAD_RUN_ACCOUNT_REFUSAL_CODES } from "@orb/contracts/workloads";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

// Every reason vocabulary the contracts declare as a list or a code table, each read from its own export. A vocabulary that gains a
// member needs no edit here; a new one is added here and to the registry.
const DECLARED_VOCABULARIES = {
  assetUpload: Object.values(ASSET_UPLOAD_REFUSAL_CODES),
  connection: Object.values(CONNECTION_OP_CODES),
  extraction: Object.values(EXTRACTION_OP_CODES),
  pluginUiHost: Object.values(PLUGIN_UI_HOST_CALL_CODES),
  ipCertificate: IP_CERTIFICATE_REFUSALS,
  relayBinary: RELAY_BINARY_REFUSALS,
  share: SHARE_REFUSALS,
  workloadRunAccount: WORKLOAD_RUN_ACCOUNT_REFUSAL_CODES,
} satisfies Record<string, readonly string[]>;

test("every reason the registry holds is admitted", () => {
  expect(REFUSAL_REASONS.length).toBeGreaterThan(0);
  expect(nonEmpty(REFUSAL_REASONS).filter((reason) => !isRefusalReason(reason))).toEqual([]);
});

for (const [name, reasons] of Object.entries(DECLARED_VOCABULARIES)) {
  test(`the ${name} vocabulary is held whole by the registry`, () => {
    expect(reasons.length).toBeGreaterThan(0);
    expect(nonEmpty(reasons).filter((reason) => !REFUSAL_REASONS.some((held) => held === reason))).toEqual([]);
  });
}

test("a provider failure and an automation rule refusal are admitted by their prefix and code", () => {
  expect(isRefusalReason(`${PROVIDER_FAILURE_REASON_PREFIX}rate_limit`)).toBe(true);
  expect(isRefusalReason(ruleRefusalReason(AUTOMATION_RULE_REFUSAL_CODE.badCel))).toBe(true);
});

test("a reason no contract declares is refused, as is the empty reason and a rule prefix with no code", () => {
  expect(isRefusalReason("")).toBe(false);
  expect(isRefusalReason("automation_rule_not_a_code")).toBe(false);
});
