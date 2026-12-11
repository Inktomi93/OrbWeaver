// @subject packages/server/src/domain/embeddings/verbs/store.ts
// @subject packages/default-content/src/embeddings.ts
// A sign-up's shipped cards index from their packaged vectors on the built-in encoder, so the seed spends no native
// text call on them; a card whose text the person changed misses the packaged vector and reaches the model. The
// composed root runs the production seeders and indexer over a scripted local-light model edge.
import { BUILT_IN_EMBED_DIMS, LOCAL_LIGHT_SEED_ROWS } from "@orb/contracts/inference";
import type { LocalLightModelCache } from "@orb/inference";
import { buildCardEmbedText, DEFAULT_CHARACTER_CARDS } from "@orb/server/domain/character";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const unscripted = (): Promise<never> => Promise.reject(new Error("unscripted local-light model call"));
const EDITED_DESCRIPTION = "A lighthouse keeper who writes letters to the sea, rewritten by the person who owns the card.";

test("a sign-up's shipped cards take their packaged vectors on the built-in encoder, while an edited card reaches the model", async () => {
  // Two replies: binding the encoder probes its width once, and the edited card spends the other. A shipped card that
  // reached the model would overdraw the plan.
  using plan = finiteReplies("local-light text encode", [new Float32Array(BUILT_IN_EMBED_DIMS).fill(1), new Float32Array(BUILT_IN_EMBED_DIMS).fill(1)]);
  const encoded: string[] = [];
  const localLightCache: LocalLightModelCache = {
    embedTexts: (_model, texts) => {
      encoded.push(...texts);
      return Promise.resolve(texts.map(() => plan.take()));
    },
    embedImages: unscripted,
    embedClipTexts: unscripted,
    scorePairs: unscripted,
    // Each model call waits for its load first; this scripted edge has nothing to load.
    preload: () => Promise.resolve(),
    loadFailed: () => false,
  };
  // A booted box indexes on its own; the test posture turns that off, so this root turns it back on.
  await using root = await createServerHarness({ localLightCache, env: { ["CORPUS_AUTOINDEX"]: "true" } });
  const owner = await root.principalFor(root.ownerId);
  const local = await root.services.connection.create({
    principal: owner,
    providerId: "local-light",
    credentialId: null,
    baseUrl: null,
    model: LOCAL_LIGHT_SEED_ROWS[0].model,
    allowBackground: true,
  });
  await root.services.connection.setBinding({ principal: owner, task: "embed", connectionId: local.id });
  await root.app.contentSeeder.ensureSeeded(owner);
  await root.settleBackground();
  const shipped = (await root.services.character.list({ principal: owner })).items;
  expect(shipped.length, "the premise: the seed made the shipped cards").toBeGreaterThan(0);
  const shippedTexts = DEFAULT_CHARACTER_CARDS.map((card) =>
    buildCardEmbedText({
      name: card.input.name,
      description: card.input.description,
      personality: card.input.personality ?? null,
      scenario: card.input.scenario ?? null,
      greetings: card.input.greetings ?? [],
    }),
  );
  expect(encoded.filter((text) => shippedTexts.includes(text))).toEqual([]);
  expect(encoded, "the premise: the encoder reached the model once, for its width").toHaveLength(1);

  const edited = present(shipped[0]);
  await root.services.character.update({
    principal: owner,
    characterId: edited.id,
    input: { description: EDITED_DESCRIPTION },
    signal: new AbortController().signal,
  });
  await root.settleBackground();
  expect(encoded).toHaveLength(2);
  expect(encoded[1]).toContain(EDITED_DESCRIPTION);
});
