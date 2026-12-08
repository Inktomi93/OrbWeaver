// @subject packages/inference/src/capability/sources/curated/google.ts
// Every image model Google's model page lists is offered by a Google connection as an image generator that edits: it
// serves generateImage, answers with an image, and takes an init picture. The ids are the page's own
// (https://ai.google.dev/gemini-api/docs/models), written out here because the listing is the subject.
// Model ids: the page lists shut-down image ids (gemini-2.5-flash-image, gemini-3-pro-image) beside nano-banana-2.1, and the case is that every listed image id edits.
import { MS_PER_MINUTE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const GOOGLE_PROVIDER = "google";
const GENERATE_CONTENT = "generateContent";

const LISTED_IMAGE_MODELS = [
  "gemini-nano-banana-2.1",
  "gemini-3.1-flash-image",
  "gemini-3.1-flash-lite-image",
  "gemini-3-pro-image",
  "gemini-2.5-flash-image",
] as const;

/** Google's native model list, as it names each model: a `models/` prefix and the methods it serves. */
const listedRows = LISTED_IMAGE_MODELS.map((id) => ({ name: `models/${id}`, supportedGenerationMethods: [GENERATE_CONTENT] }));

test.for(LISTED_IMAGE_MODELS)("a Google connection on %s serves image generation as an editing image model", async (model) => {
  await using root = await createRuntimeRoot({
    providerFetch: () => Promise.resolve(Response.json({ models: listedRows })),
  });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: GOOGLE_PROVIDER, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: GOOGLE_PROVIDER, credentialId: credential.id, baseUrl: null, model });
  root.clock.advance(MS_PER_MINUTE);
  const view = capabilityReadOf(
    await root.services.connection.capabilities({ principal, connectionId: row.id, signal: new AbortController().signal, reach: "list" }),
  );
  expect({
    image: view.tasks.includes("generateImage"),
    outputs: view.capability.kind === "generation" ? view.capability.generation.output.modalities : [],
    edits: view.capability.kind === "generation" && view.capability.generation.image?.edit === true,
  }).toEqual({ image: true, outputs: ["text", "image"], edits: true });
});
