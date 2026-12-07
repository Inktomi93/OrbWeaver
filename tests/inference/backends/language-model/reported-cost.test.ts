// @subject packages/inference/src/backends/language-model/result.ts
// The spend a server states on its own usage frame. On a BYOK connection the frame's `cost` is the gateway fee and the
// upstream figure the provider's charge, so the spend is their sum with both kept; a BYOK frame without the upstream
// figure and a charge in another currency state no dollar spend; a frame with no cost states none either.

import { expect, test } from "@orb/testkit/node";
import { reportedCostOf } from "#inference/backends/language-model/result.ts";

test("a plain charge is the spend, with the prompt and completion split under either spelling", () => {
  expect(reportedCostOf({ cost: 0.5 })).toStrictEqual({ costUsd: 0.5, costDetails: { totalUsd: 0.5 } });

  expect(
    reportedCostOf({ cost: 0.5, ["cost_details"]: { ["upstream_inference_prompt_cost"]: 0.125, ["upstream_inference_completions_cost"]: 0.25 } }),
  ).toStrictEqual({
    costUsd: 0.5,
    costDetails: { totalUsd: 0.5, promptUsd: 0.125, completionUsd: 0.25 },
  });
  expect(
    reportedCostOf({ cost: 0.5, ["cost_details"]: { ["upstream_inference_input_cost"]: 0.0625, ["upstream_inference_output_cost"]: 0.375 } }),
  ).toStrictEqual({
    costUsd: 0.5,
    costDetails: { totalUsd: 0.5, promptUsd: 0.0625, completionUsd: 0.375 },
  });
});

test("a BYOK charge is the gateway fee plus the upstream charge, both kept on the record, and a non-BYOK frame's upstream figure is not added", () => {
  const split = { ["upstream_inference_cost"]: 0.5, ["upstream_inference_prompt_cost"]: 0.125, ["upstream_inference_completions_cost"]: 0.375 };

  expect(reportedCostOf({ cost: 0.25, ["is_byok"]: true, ["cost_details"]: split })).toStrictEqual({
    costUsd: 0.75,
    costDetails: { totalUsd: 0.75, promptUsd: 0.125, completionUsd: 0.375, upstreamUsd: 0.5, gatewayUsd: 0.25 },
  });
  expect(reportedCostOf({ cost: 0.25, ["is_byok"]: false, ["cost_details"]: split })).toStrictEqual({
    costUsd: 0.25,
    costDetails: { totalUsd: 0.25, promptUsd: 0.125, completionUsd: 0.375 },
  });
});

test("a BYOK frame without the upstream figure states no spend, since its cost is only the fee", () => {
  expect(reportedCostOf({ cost: 0.25, ["is_byok"]: true })).toBeNull();
  expect(reportedCostOf({ cost: 0.25, ["is_byok"]: true, ["cost_details"]: { ["upstream_inference_cost"]: null } })).toBeNull();
});

test("a charge in another currency states no dollar spend, and a currency named in lower case is still dollars", () => {
  expect(reportedCostOf({ cost: 0.4, currency: "XNO" })).toBeNull();
  expect(reportedCostOf({ cost: 0.4, currency: "usd" })).toStrictEqual({ costUsd: 0.4, costDetails: { totalUsd: 0.4 } });
});

test("a frame with no cost, a null cost or a usage that is not an object states no spend", () => {
  expect(reportedCostOf({ ["total_tokens"]: 5 })).toBeNull();
  expect(reportedCostOf({ cost: null })).toBeNull();
  expect(reportedCostOf("not usage")).toBeNull();
  expect(reportedCostOf(undefined)).toBeNull();
});
