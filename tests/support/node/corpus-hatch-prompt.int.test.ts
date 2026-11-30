// @subject tests/support/node/corpus-actors.ts
// The corpus answers the buddy's hatch prompt for the accounts it names, through each account's own caller, and for no other.
import { BUDDY_HATCH_PROMPT_NEVER } from "@orb/contracts/settings";
import { silenceCorpusHatchPrompt } from "./corpus-actors.ts";
import { expect, test } from "./fixtures.ts";

test("silencing the hatch prompt answers it for each named account and leaves every other account asking", async ({ harness, ownerCaller, otherCaller }) => {
  const bystander = await harness.actor();
  const bystanderCaller = await harness.internalCallerFor(bystander.id);
  const asked = async (caller: typeof ownerCaller): Promise<number | typeof BUDDY_HATCH_PROMPT_NEVER> =>
    (await caller.settings.getUserSettings()).config.buddy.hatchPrompt;
  // The control: every account starts on the prompt's first ask.
  expect([await asked(ownerCaller), await asked(otherCaller), await asked(bystanderCaller)]).toEqual([0, 0, 0]);

  const other = await otherCaller.sessions.me();
  await silenceCorpusHatchPrompt(harness, [harness.ownerId, other.userId]);

  expect([await asked(ownerCaller), await asked(otherCaller)]).toEqual([BUDDY_HATCH_PROMPT_NEVER, BUDDY_HATCH_PROMPT_NEVER]);
  expect(await asked(bystanderCaller)).toBe(0);
});
