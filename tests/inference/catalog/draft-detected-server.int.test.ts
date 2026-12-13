// @subject packages/inference/src/catalog/listing.ts
// A draft's model list names the server its URL answers as, so the add dialog can pre-select "What is it?" before
// anything is saved. Only a draft asks: the list of a saved connection spends no identification probes. A server none of
// the known ones answers as, and a row that does not detect, name no server.

import { CUSTOM_OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "../roles/runtime.fixtures.ts";

const ROOT = "http://8.8.8.8:9999";
const BASE_URL = `${ROOT}/v1`;
const MODEL = "vendor/model";

const VLLM_CARD = { id: MODEL, object: "model", ["owned_by"]: "vllm", root: null, permission: [] };

/** A server whose list is `card`'s, counting every request it answers. */
function serverOf(card: object, requests: string[]): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    requests.push(pathname);
    return Promise.resolve(pathname === "/v1/models" ? Response.json({ object: "list", data: [card] }) : new Response("{}", { status: HTTP_STATUS.notFound }));
  };
}

test("a draft's list names the server its URL answers as, and a saved connection's list asks nothing more", async () => {
  const requests: string[] = [];
  await using root = await createServerHarness({ startJobs: false, providerFetch: serverOf(VLLM_CARD, requests) });
  const caller = await root.internalCallerFor(root.ownerId);

  const draft = await caller.connection.draftCatalogModels({ providerId: CUSTOM_OPENAI_PROVIDER_ID, baseUrl: BASE_URL });
  expect(draft).toMatchObject({ listed: true, detectedServer: VLLM_PROVIDER_ID });
  // The positive control for the absence below: the identification probes do reach this server when a draft asks.
  expect(requests).toContain("/props");

  // The same server read as a saved connection's list: it lists, and spends no probe beyond the list itself.
  const saved = await caller.connection.create({ providerId: CUSTOM_OPENAI_PROVIDER_ID, credentialId: null, baseUrl: BASE_URL, model: MODEL });
  requests.length = 0;
  const relisted = await caller.connection.catalogModels({ connectionId: saved.id });
  expect(relisted.listed).toBe(true);
  expect(relisted).not.toHaveProperty("detectedServer");
  expect(requests).not.toContain("/props");
});

test("a server none of the known ones answers as is listed with no detected server", async () => {
  const requests: string[] = [];
  await using root = await createServerHarness({ startJobs: false, providerFetch: serverOf({ id: MODEL, object: "model" }, requests) });
  const caller = await root.internalCallerFor(root.ownerId);

  const draft = await caller.connection.draftCatalogModels({ providerId: CUSTOM_OPENAI_PROVIDER_ID, baseUrl: BASE_URL });
  expect(draft.listed).toBe(true);
  expect(draft).not.toHaveProperty("detectedServer");
  // The positive control: the draft did ask the server to identify itself, and it answered as none of them.
  expect(requests).toContain("/props");
});

/** llama-swap fronting vLLM: the proxy's own list names no server, `/running` says whether the lane is loaded, and the
 *  lane's pass-through answers as the vLLM behind it. */
function llamaSwapOf(state: string, requests: string[]): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    requests.push(pathname);
    const answers: Readonly<Record<string, unknown>> = {
      "/v1/models": { object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "llama-swap" }] },
      "/running": { running: [{ model: MODEL, state }] },
      [`/upstream/${MODEL}/v1/models`]: { object: "list", data: [VLLM_CARD] },
    };
    const answer = answers[pathname];
    return Promise.resolve(answer === undefined ? new Response("{}", { status: HTTP_STATUS.notFound }) : Response.json(answer));
  };
}

test("behind a model proxy a draft names the model's server once the model is picked and loaded", async () => {
  const requests: string[] = [];
  await using root = await createServerHarness({ startJobs: false, providerFetch: llamaSwapOf("ready", requests) });
  const caller = await root.internalCallerFor(root.ownerId);

  const unpicked = await caller.connection.draftCatalogModels({ providerId: CUSTOM_OPENAI_PROVIDER_ID, baseUrl: BASE_URL });
  expect(unpicked).not.toHaveProperty("detectedServer");
  const picked = await caller.connection.draftCatalogModels({ providerId: CUSTOM_OPENAI_PROVIDER_ID, baseUrl: BASE_URL, model: MODEL });
  expect(picked).toMatchObject({ listed: true, detectedServer: VLLM_PROVIDER_ID });
});

test("behind a model proxy a draft dials nothing through for a model the proxy has not loaded", async () => {
  const requests: string[] = [];
  await using root = await createServerHarness({ startJobs: false, providerFetch: llamaSwapOf("stopped", requests) });
  const caller = await root.internalCallerFor(root.ownerId);

  const picked = await caller.connection.draftCatalogModels({ providerId: CUSTOM_OPENAI_PROVIDER_ID, baseUrl: BASE_URL, model: MODEL });
  expect(picked.listed).toBe(true);
  expect(picked).not.toHaveProperty("detectedServer");
  // The proxy's not-loaded refusal reaches the listing as itself: the probe's pinned GET hands a rejected fetch on
  // unchanged, so the listing still tells "not loaded" from "nothing answered".
  expect(picked).toMatchObject({ proxy: true, modelNotLoaded: true });
  // The positive control: the readiness check ran, and nothing was sent down the pass-through.
  expect(requests).toContain("/running");
  expect(nonEmpty(requests).filter((path) => path.startsWith("/upstream/"))).toStrictEqual([]);
});
