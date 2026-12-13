// @subject packages/server/src/entry/boot/seed-local-light.ts
// @subject packages/server/src/domain/connection/verbs/local-light-policy.ts
// @subject packages/server/src/domain/sessions/persistence/users.ts

import { handleSchema } from "@orb/contracts/identity";
import { connectionBindings } from "@orb/db";
import { runPostComposeBoot } from "@orb/server/entry/boot";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { refuseWrites } from "@orb/testkit/node/composed";
import { bootGrantFor } from "@orb/testkit/node/helpers";

test("boot continues across a real binding refusal, and the composed post-boot account mint survives and repairs its own floor", async ({
  db,
  app,
  clock,
  harness,
}) => {
  // Accounts whose mint-time floor lost its binding writes: the mint survives and the boot sweep repairs it.
  await using refusal = await refuseWrites(db, { table: connectionBindings, event: "INSERT", message: "binding refused" });
  const first = await harness.actor();
  const second = await harness.actor({ enabled: false });
  const bound: string[] = [];
  const boot = {
    db: bootGrantFor(db),
    logger: harness.logger,
    now: (): number => clock.now(),
    idSource: harness.idSource,
    composed: {
      ...app,
      detachEmbedReindex: (id: string): void => {
        bound.push(id);
      },
    },
  };
  await runPostComposeBoot(boot);
  for (const user of [first, second]) {
    expect(await app.services.connection.list({ principal: await harness.principalFor(user.id) })).toHaveLength(2);
  }
  expect(bound).toEqual([]);
  const minted = await app.sessions.ensureUser(handleSchema.parse("after_boot_refusal"));
  expect(await app.sessions.loadUserById(minted)).toMatchObject({ handle: "after_boot_refusal" });
  const mintedPrincipal = await harness.principalFor(minted);
  const bindingsOf = async (): Promise<NonNullable<Awaited<ReturnType<typeof app.services.connection.listBindings>>[number]["binding"]>[]> =>
    (await app.services.connection.listBindings({ signal: new AbortController().signal, principal: mintedPrincipal })).flatMap(({ binding }) =>
      binding === null ? [] : [binding],
    );
  expect(await app.services.connection.list({ principal: mintedPrincipal })).toHaveLength(2);
  expect(await bindingsOf()).toEqual([]);
  await refusal.lift();
  await app.seedUserConnections(minted);
  const repaired = await bindingsOf();
  expect(new Set(repaired.map((row) => row.task))).toEqual(new Set(["embed", "imageEmbed", "rerank"]));
  expect(nonEmpty(repaired).every((row) => row.actorKind === "user" && row.userId === minted)).toBe(true);
  await runPostComposeBoot(boot);
  expect(await app.services.connection.list({ principal: mintedPrincipal })).toHaveLength(2);
  expect(new Set(bound)).toEqual(new Set([first.id, second.id]));
});

test("the owner boot mints before compose gets its floor once, from the post-compose sweep and the runtime's task read", async ({
  db,
  app,
  clock,
  harness,
}) => {
  const principal = await harness.principalFor(harness.ownerId);
  const rows = await app.services.connection.list({ principal });
  const bindings = (await app.services.connection.listBindings({ signal: new AbortController().signal, principal })).flatMap(({ binding }) =>
    binding === null ? [] : [binding],
  );
  expect(rows).toHaveLength(2);
  expect(new Set(bindings.map((row) => row.task))).toEqual(new Set(["embed", "imageEmbed", "rerank"]));
  // The image role rides the encoder row, the one the runtime reads as taking images.
  const encoder = bindings.find((row) => row.task === "embed")?.connectionId;
  expect(bindings.find((row) => row.task === "imageEmbed")?.connectionId).toBe(encoder);
  // A second sweep over the same accounts finds every row and binding in place.
  const rebound: string[] = [];
  await runPostComposeBoot({
    db: bootGrantFor(db),
    logger: harness.logger,
    now: (): number => clock.now(),
    idSource: harness.idSource,
    composed: {
      ...app,
      detachEmbedReindex: (id: string): void => {
        rebound.push(id);
      },
    },
  });
  expect(await app.services.connection.list({ principal })).toEqual(rows);
  expect(rebound).toEqual([]);
});
