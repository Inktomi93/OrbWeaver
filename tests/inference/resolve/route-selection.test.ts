// Which route of a provider row a resolve describes, and when it refuses. On `auto`, the first route in row order that
// serves the model's kind leads, at its first api. A pin names an api: the first route that speaks it and serves the kind
// leads. A model no chat api reaches (an embedding) takes the first route serving it and no api. A pin to an api the row
// does not speak, and a kind no route serves, are refused by name.
// @subject packages/inference/src/resolve/coherence.ts
import type { ConnectionApi, ModelKind, ProviderDef, UserConnection } from "@orb/contracts/inference";
import { providerDefSchema, userConnectionSchema } from "@orb/contracts/inference";
import { brandedId, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { selectRoute } from "#inference/resolve/coherence.ts";

const ids = createSeededIds();
const OWNER = brandedId("UserId").parse("route-owner");

// A hosted row with three routes: Messages first, then a chat-completions route that also holds the Responses api, then
// a second chat-completions route on its own path.
const MULTI: ProviderDef = providerDefSchema.parse({
  id: "multi-route",
  label: "Multi route",
  auth: "apiKey",
  catalog: "builtin",
  metered: true,
  baseUrl: "https://multi.example.test",
  routes: [
    { wire: "anthropic-messages", apis: ["anthropic-messages"] },
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions", "responses"] },
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"], path: "/beta" },
  ],
});
// Two routes that speak chat-completions, the first narrowed to embeddings.
const NARROWED_FIRST: ProviderDef = providerDefSchema.parse({
  id: "narrowed-first",
  label: "Narrowed first",
  auth: "apiKey",
  catalog: "builtin",
  metered: true,
  baseUrl: "https://narrowed.example.test",
  routes: [
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"], path: "/vectors", serves: ["embed"] },
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
  ],
});
// Chat only on Messages; the one route that speaks chat-completions is narrowed to embeddings.
const SPLIT: ProviderDef = providerDefSchema.parse({
  id: "split",
  label: "Split",
  auth: "apiKey",
  catalog: "builtin",
  metered: true,
  baseUrl: "https://split.example.test",
  routes: [
    { wire: "anthropic-messages", apis: ["anthropic-messages"] },
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"], serves: ["embed"] },
  ],
});
const MESSAGES_ONLY: ProviderDef = providerDefSchema.parse({
  id: "messages-only",
  label: "Messages only",
  auth: "apiKey",
  catalog: "builtin",
  metered: true,
  baseUrl: "https://messages.example.test",
  routes: [{ wire: "anthropic-messages", apis: ["anthropic-messages"] }],
});

function connectionOn(provider: ProviderDef, api: ConnectionApi): UserConnection {
  return userConnectionSchema.parse({
    id: ids.typeId(ID_PREFIX.userConnection),
    ownerId: OWNER,
    label: "Row under test",
    providerId: provider.id,
    credentialId: null,
    baseUrl: null,
    model: "any-model",
    api,
    declared: null,
    transport: null,
    modelCheck: "unchecked",
    allowBackground: true,
    promptCache: null,
    createdAt: 0,
    updatedAt: 0,
  });
}

function chosen(
  provider: ProviderDef,
  api: ConnectionApi,
  kind: ModelKind,
): { readonly wire: string; readonly path: string | null | undefined; readonly api: string | null } {
  const { route, api: chosenApi } = selectRoute(provider, connectionOn(provider, api), kind);
  return { wire: route.wire, path: route.path, api: chosenApi };
}

test("on auto the first route serving the kind leads at its first api", () => {
  expect(chosen(MULTI, "auto", "generation")).toMatchObject({ wire: "anthropic-messages", api: "anthropic-messages" });
  expect(chosen(MULTI, "auto", "embedding")).toMatchObject({ wire: "openai-compat", api: null });
});

test("a pin leads with the first route that speaks its api and serves the kind", () => {
  expect(chosen(MULTI, "responses", "generation")).toMatchObject({ wire: "openai-compat", api: "responses" });
  expect(chosen(MULTI, "chat-completions", "generation")).toMatchObject({ wire: "openai-compat", api: "chat-completions", path: undefined });
  // A model no chat api reaches takes the first route that serves it, whatever api the row is pinned to.
  expect(chosen(MULTI, "responses", "embedding")).toMatchObject({ wire: "openai-compat", api: null });
});

test("a pin skips a route that speaks the api but not the kind, and stays on the first that speaks it when none serves the kind", () => {
  expect(chosen(NARROWED_FIRST, "chat-completions", "generation")).toMatchObject({ wire: "openai-compat", path: undefined, api: "chat-completions" });
  expect(chosen(NARROWED_FIRST, "auto", "generation")).toMatchObject({ path: undefined, api: "chat-completions" });
  expect(chosen(SPLIT, "chat-completions", "generation")).toMatchObject({ wire: "openai-compat", api: "chat-completions" });
});

test("a pin to an api the row does not speak is refused by name, and so is a kind no route serves", () => {
  expect(() => selectRoute(MESSAGES_ONLY, connectionOn(MESSAGES_ONLY, "responses"), "generation")).toThrow(
    expect.objectContaining({
      kind: "invalid",
      retryable: false,
      message: 'connection "Row under test" names api "responses", which provider "messages-only" does not speak',
    }),
  );
  const noRoute = expect.objectContaining({ kind: "invalid", retryable: false, message: 'provider "messages-only" has no route serving a embedding task' });
  expect(() => selectRoute(MESSAGES_ONLY, connectionOn(MESSAGES_ONLY, "auto"), "embedding")).toThrow(noRoute);
  expect(() => selectRoute(MESSAGES_ONLY, connectionOn(MESSAGES_ONLY, "anthropic-messages"), "embedding")).toThrow(noRoute);
});
