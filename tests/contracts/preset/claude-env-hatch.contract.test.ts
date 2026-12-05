// @subject packages/contracts/src/preset/index.ts
// A preset's `claudeEnv` hatch reaches the agent-sdk child and a preset crosses users, so the hatch admits only the
// closed runtime knob list (D372). The write door refuses every other name, a credential, routing or host-credential one
// among them; a stored or imported preset carrying one still loads with that name dropped and every other knob kept, and
// an import names the dropped field without its value.
import {
  buildPresetFile,
  CLAUDE_CHILD_PINNED_ENV_KEYS,
  CLAUDE_RUNTIME_ENV_KNOBS,
  DEFAULT_PROMPT_CONFIG,
  PROMPT_CONFIG_SCHEMA_VERSION,
  parsePresetFile,
  promptConfigConfig,
  promptConfigWriteSchema,
  RESERVED_CLAUDE_ENV_KEYS,
} from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";

// A synthetic value that must never be echoed by a note.
const PLANTED = "claude-env-hatch-planted-value";
const KEPT_KNOB = "MAX_THINKING_TOKENS";
const KEPT_VALUE = "2048";
const TEMPERATURE = 0.7;
// Any pinned name: each is refused by the hatch.
const [REFUSED] = CLAUDE_CHILD_PINNED_ENV_KEYS;

function withHatch(claudeEnv: Readonly<Record<string, string>>): unknown {
  return { ...DEFAULT_PROMPT_CONFIG, params: { temperature: TEMPERATURE, advanced: { claudeEnv } } };
}

test.each(RESERVED_CLAUDE_ENV_KEYS)("the write door refuses the reserved name %s in the hatch", (name) => {
  const written = promptConfigWriteSchema.safeParse(withHatch({ [name]: PLANTED }));
  expect(written.success).toBe(false);
  expect(written.error?.issues.map((issue) => issue.path.join("."))).toContain(`params.advanced.claudeEnv.${name}`);
});

test.each(CLAUDE_RUNTIME_ENV_KNOBS)("the write door admits the runtime knob %s", (name) => {
  expect(promptConfigWriteSchema.safeParse(withHatch({ [name]: KEPT_VALUE })).success).toBe(true);
});

test("a stored preset carrying a refused name reads intact with that name dropped and every other knob kept", () => {
  const outcome = promptConfigConfig.parseOutcome(withHatch({ [REFUSED]: PLANTED, [KEPT_KNOB]: KEPT_VALUE }), PROMPT_CONFIG_SCHEMA_VERSION);
  expect(outcome.intact).toBe(true);
  expect(outcome.value.params).toEqual({ temperature: TEMPERATURE, advanced: { claudeEnv: { [KEPT_KNOB]: KEPT_VALUE } } });
});

test("an imported preset file carrying a refused name imports without it and names the field, never its value", () => {
  const file = { ...buildPresetFile("hatch", DEFAULT_PROMPT_CONFIG), config: withHatch({ [REFUSED]: PLANTED, [KEPT_KNOB]: KEPT_VALUE }) };
  const parsed = parsePresetFile(file);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  expect(parsed.config.params).toEqual({ temperature: TEMPERATURE, advanced: { claudeEnv: { [KEPT_KNOB]: KEPT_VALUE } } });
  expect(parsed.leftOut.map(({ field }) => field)).toEqual([`params.advanced.claudeEnv.${REFUSED}`]);
  expect(JSON.stringify(parsed.leftOut)).not.toContain(PLANTED);
});
