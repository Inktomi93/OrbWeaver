// @subject packages/server/src/domain/discovery/verbs/views.ts
// @subject packages/server/src/domain/discovery/persistence/summary-reads.ts
// The distilled overview, sub-genres, model and time reach a reader through the summary read, for the owner of a distilled card only.

import { createCharacterSchema } from "@orb/contracts/character";
import type { AdmittedFunder } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCharacterDistillations,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";

const DISTILLATION_REPLY = "character_distillation";
const OVERVIEW = "The keeper holds the walls against every siege, and trusts no one who arrives after dark.";
const SUB_GENRES = ["dark fantasy", "siege drama"];

test("a distilled card reads back its overview, sub-genres, model and time; an undistilled or foreign card reads null", async () => {
  const replies = new Map(CORPUS_STRUCTURED_REPLIES);
  const wire = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    structuredReplies: replies,
    images: [],
  });
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const principal = await root.principalFor(root.ownerId);
  await seedCorpusConnections(root, principal);
  const [keeper, undistilled] = await Promise.all(
    ["summary-keeper", "summary-plain"].map((handle) =>
      root.services.character.create({ principal, input: createCharacterSchema.parse({ handle, name: handle, description: `${handle} keeps watch.` }) }),
    ),
  );
  if (keeper === undefined || undistilled === undefined) {
    throw new Error("the production character verb returned no card");
  }
  replies.set(
    DISTILLATION_REPLY,
    JSON.stringify({
      genre: "fantasy",
      subGenres: SUB_GENRES,
      tone: "gritty",
      setting: "A keep",
      tags: ["keep", "siege", "oath"],
      elevatorPitch: "A keeper holds the walls.",
      overview: OVERVIEW,
    }),
  );
  root.clock.advance(60_000);
  const distilledAt = root.clock.now();
  await seedCharacterDistillations(root, {
    signal: new AbortController().signal,
    ownerId: root.ownerId,
    funderUserId: castId<AdmittedFunder>(root.ownerId),
    characterId: keeper.id,
  });

  const owner = await root.internalCallerFor(root.ownerId);
  expect(await owner.discovery.characterSummary({ characterId: keeper.id })).toEqual({
    overview: OVERVIEW,
    subGenres: SUB_GENRES,
    model: CORPUS_TEXT_MODEL,
    computedAt: distilledAt,
  });
  expect(await owner.discovery.characterSummary({ characterId: undistilled.id })).toBeNull();

  const stranger = await root.internalCallerFor((await root.actor()).id);
  expect(await stranger.discovery.characterSummary({ characterId: keeper.id })).toBeNull();
});
