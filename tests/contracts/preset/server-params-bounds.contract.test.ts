// @subject packages/contracts/src/preset/index.ts
// A preset's server-parameter values ride every turn, so the save door bounds each text value and its key. A preset an
// earlier build stored past a bound still reads with that value and every other setting kept; only its next save meets
// the bound.
import { MAX_PARAM_KEY_LENGTH, MAX_PARAM_TEXT_LENGTH } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG, PROMPT_CONFIG_SCHEMA_VERSION, promptConfigConfig, promptConfigWriteSchema } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";

const TEMPERATURE = 0.7;
const PAST_TEXT = "x".repeat(MAX_PARAM_TEXT_LENGTH + 1);
const PAST_KEY = "k".repeat(MAX_PARAM_KEY_LENGTH + 1);

function withServerParams(serverParams: Readonly<Record<string, unknown>>): unknown {
  return { ...DEFAULT_PROMPT_CONFIG, params: { temperature: TEMPERATURE, serverParams } };
}

test("a stored preset with a server-parameter value or key past its bound reads intact, every setting kept", () => {
  const serverParams = { grammar: PAST_TEXT, [PAST_KEY]: 1, ["tail_free"]: 0.5 };
  const outcome = promptConfigConfig.parseOutcome(withServerParams(serverParams), PROMPT_CONFIG_SCHEMA_VERSION);
  expect(outcome.intact).toBe(true);
  expect(outcome.value.params).toEqual({ temperature: TEMPERATURE, serverParams });
});

test("the save door refuses a server-parameter value or key past its bound, at that field, and takes one at the bound", () => {
  expect(promptConfigWriteSchema.safeParse(withServerParams({ grammar: "x".repeat(MAX_PARAM_TEXT_LENGTH) })).success).toBe(true);
  const pastValue = promptConfigWriteSchema.safeParse(withServerParams({ grammar: PAST_TEXT }));
  expect(pastValue.error?.issues.map((issue) => issue.path.join("."))).toEqual(["params.serverParams.grammar"]);
  expect(promptConfigWriteSchema.safeParse(withServerParams({ [PAST_KEY]: 1 })).success).toBe(false);
});
