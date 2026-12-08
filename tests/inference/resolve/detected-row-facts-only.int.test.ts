// @subject packages/inference/src/resolve/resolve-task.ts
// A detected server states FACTS — window, modalities, kind, its model-info reader — never the connection's routes or
// its task ceiling. Those are the REGISTERED row's: a custom row that declares a route must still resolve when the
// server behind it identifies as a built-in row that lists fewer routes, and a row that narrows `serves` keeps that
// narrowing. Detection keeps supplying the facts either way.

import { providerIdSchema } from "@orb/contracts/inference";
import { makeProviderRowInput } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { createServerHarness } from "../roles/runtime.fixtures.ts";

const ROOT = "http://8.8.8.8:9999";
const BASE_URL = `${ROOT}/v1`;
const MODEL = "vendor/model";
const REGISTERED = "acme-box";
const DETECTED = "llama-cpp";

/** The server at the connection's URL: a plain OpenAI list, and llama.cpp's own `/props` identity. */
const server: typeof fetch = (input, init) => {
  const { pathname } = new URL(new Request(input, init).url);
  if (pathname === "/props") {
    return Promise.resolve(Response.json({ ["build_info"]: "b6543-5f2c8e1" }));
  }
  return Promise.resolve(Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] }));
};

test("a detected server never takes the registered row's routes or task ceiling with it", async () => {
  await using root = await createServerHarness({ startJobs: false, providerFetch: server });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({
    provider: makeProviderRowInput(REGISTERED, {
      label: "Acme box",
      // Two routes, and a ceiling narrowed to chat alone: neither is a fact any probe can know.
      apis: ["chat-completions", "responses"],
      serves: ["chat"],
      features: { detectServer: true },
    }),
  });
  const row = await caller.connection.create({
    providerId: providerIdSchema.parse(REGISTERED),
    credentialId: null,
    baseUrl: BASE_URL,
    model: MODEL,
    api: "responses",
  });
  // Positive control: the server did identify as the built-in row, so this read really ran against a detected row.
  const read = capabilityReadOf(await caller.connection.capabilities({ reach: "full", connectionId: row.id }));
  expect(read.behavedAs).toEqual({ source: "detected", providerId: DETECTED });
  // The ceiling is the registered row's narrowing, never the wire's whole generation set the detected row would offer.
  expect(read.tasks).toEqual(["chat"]);

  // The registered row's declared route resolves; the detected row lists `chat-completions` alone.
  const principal = await root.principalFor(root.ownerId);
  const { resolved } = await root.app.runtime.resolve({
    reach: "full",
    principal,
    task: "chat",
    connectionId: row.id,
    signal: new AbortController().signal,
  });
  expect(resolved.api).toBe("responses");
});
