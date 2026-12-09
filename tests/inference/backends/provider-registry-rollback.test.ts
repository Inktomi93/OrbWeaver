// @subject packages/inference/src/backends/providers.ts
// A plugin activation whose publish fails has its claim link rolled back. When the rollback fails as well, the thrown
// error holds both failures in its own fields, so a log of the activation failure names the rollback beside the publish.

import type { ProviderDef } from "@orb/contracts/inference";
import { providerDefSchema } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, pluginProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createProviderRegistry } from "#inference/backends/providers.ts";
import type { ProviderSnapshot, ProviderStore } from "#inference/contract/runtime.ts";

const PLUGIN_NAME = "acme-plugin";

const row: ProviderDef = providerDefSchema.parse({
  id: pluginProviderId(PLUGIN_NAME, "acme"),
  label: "Acme",
  wire: "openai-compat",
  dialect: "openai-compatible",
  auth: "endpoint",
  apis: ["chat-completions"],
  catalog: "url",
  metered: false,
});

const unused = (): Promise<never> => Promise.reject(new Error("the store call is not part of this case"));

/** A store whose second read, the activation's publish after the registry's own start-up read, fails with `publishError`. */
function storeFailingAfterStart(publishError: Error, removePlugin: ProviderStore["removePlugin"]): ProviderStore {
  let reads = 0;
  return {
    list: (): Promise<ProviderSnapshot> => {
      reads += 1;
      return reads === 2 ? Promise.reject(publishError) : Promise.resolve({ rows: [], installs: [] });
    },
    createAdmin: unused,
    updateAdmin: unused,
    removeAdmin: unused,
    replacePlugin: () => Promise.resolve({ ok: true }),
    removePlugin,
  };
}

const plugin = createSeededIds().typeId(ID_PREFIX.plugin);
const origin = { plugin, pluginName: PLUGIN_NAME };

test("a failed rollback after a failed publish throws one error holding both failures", async () => {
  const publishError = new Error("the live registry refused the snapshot");
  const rollbackError = new Error("the claim link would not delete");
  const registry = await createProviderRegistry(storeFailingAfterStart(publishError, () => Promise.reject(rollbackError)));

  const thrown = await registry.registerPlugin([row], origin).then(
    () => undefined,
    (error: unknown) => error,
  );

  if (!(thrown instanceof SuppressedError)) {
    throw new Error("the double failure was not thrown as one SuppressedError", { cause: thrown });
  }
  expect(thrown.error).toBe(rollbackError);
  expect(thrown.suppressed).toBe(publishError);
});

test("a rollback that succeeds rethrows the publish failure itself", async () => {
  const publishError = new Error("the live registry refused the snapshot");
  const registry = await createProviderRegistry(storeFailingAfterStart(publishError, () => Promise.resolve()));

  await expect(registry.registerPlugin([row], origin)).rejects.toBe(publishError);
});
