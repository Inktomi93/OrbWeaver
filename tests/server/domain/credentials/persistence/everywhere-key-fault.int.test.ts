// "Use for everything" reads the row's facts at full reach, which opens the stored key. A key that no longer decrypts is
// a server fault, not a provider's answer: the write refuses with the decrypt failure and binds nothing, instead of
// binding the row on the facts already held and leaving every turn on it to fail.
// Storage is the subject: the stored key's sealed bytes are damaged in place, a state no verb writes.
// @subject packages/inference/src/resolve/fact-warm.ts

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { userCredentials } from "@orb/db";
import { CREDENTIALS_OP_CODES } from "@orb/server/domain/credentials";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { eq } from "drizzle-orm";

const FOREIGN_TAG = Buffer.alloc(16, 9).toString("base64");

test("a stored key that no longer decrypts refuses use-for-everything and binds nothing", async () => {
  await using root = await createServerHarness({ logLevel: "error", secretBoxKey: SECRET_BOX_TEST_KEY });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: CUSTOM_OPENAI_PROVIDER_ID, key: "everywhere-fault-key" });
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: "http://127.0.0.1:9999/v1",
    model: "fault-chat",
    allowBackground: true,
    declared: { kind: "generation", server: { detectServer: false } },
  });

  await root.db.update(userCredentials).set({ tag: FOREIGN_TAG }).where(eq(userCredentials.id, credential.id));
  await expect(root.services.connection.useForEverything({ principal, connectionId: connection.id })).rejects.toMatchObject({
    code: CREDENTIALS_OP_CODES.decryptFailed,
  });
  const bindings = await root.services.connection.listBindings({ signal: new AbortController().signal, principal });
  expect(nonEmpty(bindings).filter(({ binding }) => binding?.connectionId === connection.id)).toEqual([]);
});
