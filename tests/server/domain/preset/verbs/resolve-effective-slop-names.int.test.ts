// The preset readout previews a turn that states no names. On the user's own server Orbweaver pushes the slop list's
// phrases down itself, and only in a turn that states names, so the readout names that cause, never the cause-less drop
// that reads as a connection which takes no slop list. An antislop proxy holds the list by name, so it names no drop.
// @subject packages/inference/src/plan/preset-carriage.ts
// @subject packages/inference/src/plan/words.ts

import type { DeclaredCapability, ResolvedWarning } from "@orb/contracts/inference";
import { VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createServerHarness } from "@orb/testkit/node/composed";

const SLOP = "Slop";

function slopDrops(warnings: readonly ResolvedWarning[]): readonly ResolvedWarning[] {
  return warnings.filter((warning) => warning.code === WARNING_CODE.samplingKnobDropped && warning.knob === "slopList");
}

test("on the user's own server the readout says the slop list needs a chat that states names; on a proxy it names no drop", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const bind = async (declared: DeclaredCapability | undefined): Promise<void> => {
    const row = await root.services.connection.create({
      principal,
      providerId: VLLM_PROVIDER_ID,
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      ...(declared === undefined ? {} : { declared }),
    });
    await root.services.connection.setBinding({ principal, task: "chat", connectionId: row.id });
  };
  await root.services.wordLists.create({ principal, name: SLOP, effect: -40, entries: ["delve"] });
  const preset = await root.services.preset.create({
    userId: root.ownerId,
    name: "Slop preset",
    kind: "custom",
    config: { ...DEFAULT_PROMPT_CONFIG, params: { slopList: SLOP } },
  });
  const drops = async (): Promise<readonly ResolvedWarning[]> =>
    slopDrops((await root.services.preset.resolveEffective({ principal, id: preset.id, signal })).carriage.warnings);

  await bind(undefined);
  expect(await drops()).toEqual([expect.objectContaining({ knob: "slopList", cause: "no-names" })]);

  // Positive control: a proxy row carries the slop list by name, so the same preset names no drop at all.
  await bind({
    kind: "generation",
    server: { detectServer: false },
    routes: [
      { route: { wire: "openai-compat", api: "chat-completions", path: null }, features: { antislop: true } },
      { route: { wire: "openai-compat", api: null, path: null }, features: { antislop: true } },
    ],
  });
  expect(await drops()).toEqual([]);
});
