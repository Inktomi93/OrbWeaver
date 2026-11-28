// A bulk remove deletes every owned card it names with no outside contention, seated or not: the deletes retire
// their canon one after another, so siblings never refuse each other, and every deleted card gets its audit row, its
// avatar reaped, one change event for the call, and its id in the result. A card whose delete is refused stays, is
// named in the result's `failed`, and is neither audited nor reaped, while its siblings are deleted all the same.
// @subject packages/server/src/domain/character/verbs/bulk-remove.ts
// @subject packages/server/src/domain/stats/persistence/retire-canon.ts

import { createCharacterSchema } from "@orb/contracts/character";
import type { Principal } from "@orb/contracts/identity";
import type { UserBusEvent } from "@orb/contracts/user-bus";
import { assetKinds, assets, auditLogs, characters } from "@orb/db";
import type { AssetId, CharacterId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makeAssetBytes, refuseWrites, seedAsset } from "@orb/testkit/node/composed";
import { and, eq } from "drizzle-orm";

const CARDS = 6;
const FAULT_MESSAGE = "this card's delete is refused";
// A publish after the call marks the end of what the call delivered, so a missing event cannot hang the read.
const END: UserBusEvent = { type: "settingsChanged" };

const LAYOUT_NAMES = ["unseated", "seated", "mixed"] as const;
const LAYOUTS = { unseated: () => false, seated: () => true, mixed: (index: number) => index % 2 === 0 } as const satisfies Record<
  (typeof LAYOUT_NAMES)[number],
  (index: number) => boolean
>;

async function avatar(root: ServerTestHarness, owner: Principal): Promise<AssetId> {
  const bytes = makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset));
  return (await seedAsset(root, { automationDepth: 0, principal: owner, bytes, kind: "avatar", mime: "image/png" })).stored.assetId;
}

/** Cards that each carry an avatar of their own, the seated ones in a started room each. */
async function cards(root: ServerTestHarness, owner: Principal, seated: (index: number) => boolean): Promise<readonly CharacterId[]> {
  const ids: CharacterId[] = [];
  for (let index = 0; index < CARDS; index += 1) {
    const handle = `bulk-card-${String(index)}`;
    const avatarAssetId = await avatar(root, owner);
    const card = await root.services.character.create({
      principal: owner,
      input: createCharacterSchema.parse({ name: handle, handle, description: `Card ${handle}`, avatarAssetId }),
    });
    if (seated(index)) {
      const room = await root.services.chat.startChat({ principal: owner, characterIds: [card.id], opening: "none" });
      await root.app.chatRpgOps.postNarratorMessage(room.chat.id, "The room opens.");
    }
    ids.push(card.id);
  }
  return ids;
}

async function removalAudits(root: ServerTestHarness, owner: Principal): Promise<readonly string[]> {
  const rows = await root.db
    .select({ entityId: auditLogs.entityId })
    .from(auditLogs)
    .where(and(eq(auditLogs.actorUserId, owner.userId), eq(auditLogs.action, "character.remove")));
  return rows.map((row) => row.entityId ?? "").toSorted((a, b) => a.localeCompare(b));
}

async function ownedAvatars(root: ServerTestHarness, owner: Principal): Promise<readonly AssetId[]> {
  const rows = await root.db
    .select({ id: assets.id })
    .from(assets)
    .innerJoin(assetKinds, eq(assetKinds.assetId, assets.id))
    .where(and(eq(assets.ownerId, owner.userId), eq(assetKinds.kind, "avatar")));
  return rows.map((row) => row.id);
}

for (const layout of LAYOUT_NAMES) {
  test(`a bulk remove of ${String(CARDS)} ${layout} cards deletes them all, audits each and announces once`, async () => {
    await using root = await createServerHarness();
    const owner = await root.principalFor(root.ownerId);
    const ids = await cards(root, owner, LAYOUTS[layout]);
    const keptAvatar = await avatar(root, owner);
    const kept = await root.services.character.create({
      principal: owner,
      input: createCharacterSchema.parse({ name: "kept", handle: "kept", description: "Stays.", avatarAssetId: keptAvatar }),
    });
    expect(await ownedAvatars(root, owner)).toHaveLength(CARDS + 1);
    const stop = new AbortController();
    const events = root.app.liveBuses.user.subscribeUserEvents(owner.userId, stop.signal)[Symbol.asyncIterator]();
    try {
      const result = await root.services.character.bulkRemove({ principal: owner, characterIds: ids });

      expect(result).toEqual({ applied: ids, failed: [] });
      // Control: the card the call did not name is still there, and nothing else is.
      expect(await root.services.character.count({ principal: owner })).toBe(1);
      expect((await root.services.character.get({ principal: owner, characterId: kept.id })).id).toBe(kept.id);
      expect(await removalAudits(root, owner)).toEqual(ids.toSorted((a, b) => a.localeCompare(b)));
      // Each deleted card's avatar is reaped; the kept card's avatar stays.
      expect(await ownedAvatars(root, owner)).toEqual([keptAvatar]);
      root.app.liveBuses.user.publishUserEvent(owner.userId, END);
      const seen: UserBusEvent[] = [];
      for (let next = await events.next(); !next.done && next.value !== END; next = await events.next()) {
        seen.push(next.value);
      }
      expect(seen.filter((event) => event.type === "charactersChanged")).toEqual([{ type: "charactersChanged" }]);
      await root.services.stats.reconcile(owner.userId);
      expect((await root.services.stats.overview(owner.userId))?.characters ?? 0).toBe(0);
    } finally {
      stop.abort();
    }
  });
}

test("a bulk remove whose delete is refused for one card names it, keeps it whole and deletes and announces the others", async () => {
  await using root = await createServerHarness();
  const owner = await root.principalFor(root.ownerId);
  const [refused, ...rest] = await cards(root, owner, LAYOUTS.mixed);
  if (refused === undefined) {
    throw new Error("The case seeded no cards");
  }
  await using fault = await refuseWrites(root.db, { table: characters, event: "DELETE", message: FAULT_MESSAGE, when: `OLD.id = '${refused}'` });
  const stop = new AbortController();
  const events = root.app.liveBuses.user.subscribeUserEvents(owner.userId, stop.signal)[Symbol.asyncIterator]();
  try {
    const result = await root.services.character.bulkRemove({ principal: owner, characterIds: [refused, ...rest] });

    expect(result.applied).toEqual(rest);
    expect(result.failed).toEqual([{ characterId: refused, error: { message: expect.stringContaining(FAULT_MESSAGE) } }]);
    // The refused card is still there with its avatar and no removal audit; the deleted ones are gone.
    expect((await root.services.character.get({ principal: owner, characterId: refused })).id).toBe(refused);
    expect(await root.services.character.count({ principal: owner })).toBe(1);
    expect(await removalAudits(root, owner)).toEqual(rest.toSorted((a, b) => a.localeCompare(b)));
    expect(await ownedAvatars(root, owner)).toHaveLength(1);
    root.app.liveBuses.user.publishUserEvent(owner.userId, END);
    const seen: UserBusEvent[] = [];
    for (let next = await events.next(); !next.done && next.value !== END; next = await events.next()) {
      seen.push(next.value);
    }
    expect(seen.filter((event) => event.type === "charactersChanged")).toEqual([{ type: "charactersChanged" }]);

    // Control: with the refusal lifted the same card deletes, so the refusal and nothing else kept it.
    await fault.lift();
    expect(await root.services.character.bulkRemove({ principal: owner, characterIds: [refused] })).toEqual({ applied: [refused], failed: [] });
    expect(await root.services.character.count({ principal: owner })).toBe(0);
  } finally {
    stop.abort();
  }
});
