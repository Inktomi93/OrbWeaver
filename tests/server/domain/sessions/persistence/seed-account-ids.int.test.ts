// @subject packages/server/src/domain/sessions/persistence/users.ts
import { createListSeedAccountIds } from "@orb/server/domain/sessions";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { bootGrantFor } from "@orb/testkit/node/helpers";

test("the boot seed's account list enumerates every human account, disabled ones included, and no agent row", async ({ harness, services, app }) => {
  const enabled = await harness.actor();
  const disabled = await harness.actor();
  await services.admin.setEnabled({ principal: await harness.principalFor(harness.ownerId), userId: disabled.id, enabled: false });
  present(await app.sessions.provisionAgentPrincipal(enabled.id));
  expect((await createListSeedAccountIds(bootGrantFor(harness.db))()).toSorted()).toEqual([harness.ownerId, enabled.id, disabled.id].toSorted());
});
