// The leaderboard reads on past its first page by cursor: pages cut from one ranking join into that ranking with no row
// twice or missing, and every page states the whole ranked population.
// @subject packages/server/src/domain/stats/persistence/rollups.ts
// @subject packages/server/src/transport/trpc/routers/stats.ts
import { createCharacterSchema } from "@orb/contracts/character";
import { expect, test } from "@orb/testkit/node";

const SEATED = 5;
const PAGE = 2;

test("pages cut with a cursor join into the whole ranking, tied rows included, and each states the full total", async ({ harness, ownerCaller }) => {
  const owner = await harness.principalFor(harness.ownerId);
  // Every seated character ties at zero replies, so the order between them is the tie-break alone.
  for (let index = 0; index < SEATED; index += 1) {
    const handle = `paged-rank-${String(index)}`;
    const character = await harness.services.character.create({
      principal: owner,
      input: createCharacterSchema.parse({ handle, name: handle, description: `The ${handle} card` }),
    });
    const room = await harness.services.chat.startChat({ principal: owner, characterIds: [character.id], opening: "none" });
    await harness.app.chatRpgOps.postNarratorMessage(room.chat.id, "The room opens.");
  }

  const whole = await ownerCaller.stats.leaderboard({});
  const ranked = whole.rows.length;
  expect(ranked).toBeGreaterThan(PAGE * 2);
  expect(whole.total).toBe(ranked);

  const pages: (typeof whole)[] = [];
  for (let cursor = 0; cursor < ranked; cursor += PAGE) {
    // The page reader sends its page direction beside the cursor, as `infiniteQueryOptions` does.
    pages.push(await ownerCaller.stats.leaderboard({ limit: PAGE, cursor, direction: "forward" }));
  }
  expect(pages.map((page) => page.total)).toEqual(pages.map(() => ranked));
  expect(pages.map((page) => page.rows.length)).toEqual(pages.map((_page, index) => Math.min(PAGE, ranked - index * PAGE)));
  expect(pages.flatMap((page) => page.rows).map(({ characterId }) => characterId)).toEqual(whole.rows.map(({ characterId }) => characterId));
  expect(await ownerCaller.stats.leaderboard({ limit: PAGE, cursor: ranked })).toEqual({ total: ranked, rows: [] });
});
