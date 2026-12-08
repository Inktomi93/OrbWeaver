// @subject packages/inference/src/resolve/behave-as.ts
// The capability read says which server a connection reads its facts from and who chose it: a server the user picked is
// `picked`, one detection named is `detected`, and a pick outranks detection. A connection that reads its own row says
// nothing.

import { CUSTOM_OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { createServerHarness } from "../roles/runtime.fixtures.ts";

const ROOT = "http://8.8.8.8:9999";
const BASE_URL = `${ROOT}/v1`;
const MODEL = "vendor/model";
const LLAMA_CPP = "llama-cpp";

/** A vLLM server: its model list carries the cards only vLLM sends, which is how detection names it. */
const vllmServer: typeof fetch = (input, init) => {
  const { pathname } = new URL(new Request(input, init).url);
  return Promise.resolve(
    pathname === "/v1/models"
      ? Response.json({ object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "vllm", root: null, permission: [] }] })
      : new Response("{}", { status: HTTP_STATUS.notFound }),
  );
};

/** A server none of the known ones answers as: a plain OpenAI list. */
const plainServer: typeof fetch = (input, init) => {
  const { pathname } = new URL(new Request(input, init).url);
  return Promise.resolve(
    pathname === "/v1/models"
      ? Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] })
      : new Response("{}", { status: HTTP_STATUS.notFound }),
  );
};

test("a detected server is labelled detected, and the user's pick of another server is labelled picked", async () => {
  await using root = await createServerHarness({ startJobs: false, providerFetch: vllmServer });
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await caller.connection.create({ providerId: CUSTOM_OPENAI_PROVIDER_ID, credentialId: null, baseUrl: BASE_URL, model: MODEL });

  const detected = capabilityReadOf(await caller.connection.capabilities({ reach: "full", connectionId: row.id }));
  expect(detected.behavedAs).toEqual({ source: "detected", providerId: VLLM_PROVIDER_ID });

  // The pick of a server detection did not name replaces the guess, and is the user's own statement.
  await caller.connection.update({ connectionId: row.id, patch: { declared: { serverType: LLAMA_CPP } } });
  const picked = capabilityReadOf(await caller.connection.capabilities({ reach: "full", connectionId: row.id }));
  expect(picked.behavedAs).toEqual({ source: "picked", providerId: LLAMA_CPP });
});

test("a connection whose server is none of the known ones reads its own row and names no server", async () => {
  await using root = await createServerHarness({ startJobs: false, providerFetch: plainServer });
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await caller.connection.create({ providerId: CUSTOM_OPENAI_PROVIDER_ID, credentialId: null, baseUrl: BASE_URL, model: MODEL });

  const read = capabilityReadOf(await caller.connection.capabilities({ reach: "full", connectionId: row.id }));
  expect(read.behavedAs).toBeUndefined();
});
