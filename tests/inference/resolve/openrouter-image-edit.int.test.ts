// @subject packages/inference/src/capability/sources/advertised/openrouter.ts
// The router's catalog is the only source for an uncurated image model, and a model that takes an image and returns
// one is an editor. The advertised tier writes that fact at `image.edit`; any other spelling is stripped by the
// patch schema, so every such model read as unable to edit and `editImage` refused it.

import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const OPENROUTER = OPENROUTER_PROVIDER_ID;

/** The router's model list answers `rows` on its chat list and nothing on any side list. */
function catalog(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    return Promise.resolve(Response.json({ object: "list", data: pathname.endsWith("/models") ? rows : [], models: [] }));
  };
}

function row(id: string, input: readonly string[], output: readonly string[]): Record<string, unknown> {
  return {
    id,
    architecture: { ["input_modalities"]: input, ["output_modalities"]: output },
    ["context_length"]: 32_000,
    ["supported_parameters"]: [],
  };
}

const EDITOR = "vendor/image-editor";
const PAINTER = "vendor/image-painter";

test("an uncurated router model that takes an image and returns one can edit; one that only returns an image cannot", async () => {
  await using root = await createRuntimeRoot({
    providerFetch: catalog([row(EDITOR, ["text", "image"], ["image", "text"]), row(PAINTER, ["text"], ["image"])]),
  });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER, key: RUNTIME_KEY });
  const editsOf = async (model: string): Promise<boolean | undefined> => {
    const created = await root.services.connection.create({ principal, providerId: OPENROUTER, credentialId: credential.id, baseUrl: null, model });
    const { capability } = capabilityReadOf(
      await root.services.connection.capabilities({
        reach: "full",
        principal,
        connectionId: created.id,
        signal: new AbortController().signal,
      }),
    );
    if (capability.kind !== "generation") {
      throw new Error(`${model} resolved as ${capability.kind}`);
    }
    return capability.generation.image?.edit;
  };

  expect(await editsOf(EDITOR)).toBe(true);
  expect(await editsOf(PAINTER)).toBeUndefined();
});
