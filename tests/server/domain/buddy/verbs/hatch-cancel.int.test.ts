// @subject packages/server/src/domain/buddy/verbs/hatch.ts
// @subject packages/server/src/domain/buddy/substrate/soul.ts
// The caller's signal is the hatch's cancel: a soul generation the edge holds open ends when the request is aborted, so
// the hatch finishes on the canned soul it already wrote instead of waiting for a model nobody is reading. An attempt
// that answered before the cancel is still charged: the retry does not erase what the first attempt spent.

import { spawn } from "node:child_process";
import type { Principal } from "@orb/contracts/identity";
import { builtinProvider, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { vi } from "vitest";
import { buddyModel } from "../buddy-model.ts";

const USAGE = { promptTokens: 100, completionTokens: 10 };
// A metered first attempt: its spend must reach the ledger even when the retry cannot answer.
const STEP_USD = 2;
const HOSTED_PROVIDER = OPENROUTER_PROVIDER_ID;

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type HarnessOptions = NonNullable<Parameters<typeof createServerHarness>[0]>;
type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
const priced = (reply: CorpusProviderCompletion, costUsd: number): CorpusProviderCompletion => ({ ...reply, usage: { ...USAGE, costUsd } });

// The tool a structured request forces, if it forces one; a JSON-text request answers with text instead.
const forcedToolOf = (body: string): string | null => {
  const parsed: unknown = JSON.parse(body);
  if (!isPlainObject(parsed)) {
    return null;
  }
  const choice = parsed["tool_choice"];
  if (!isPlainObject(choice)) {
    return null;
  }
  const fn = choice["function"];
  return isPlainObject(fn) && typeof fn["name"] === "string" ? fn["name"] : null;
};
// A soul attempt the schema refuses: JSON, but no name or personality, so the turn retries once.
const invalidSoul = (body: string): CorpusProviderCompletion => {
  const forced = forcedToolOf(body);
  const payload = JSON.stringify({ title: "Moss" });
  return priced(forced === null ? { text: payload, toolCalls: [] } : { text: "", toolCalls: [{ name: forced, argumentsJson: payload }] }, STEP_USD);
};

interface HostedHatchUser {
  readonly principal: Principal;
  readonly caller: Caller;
  readonly connectionId: UserConnectionId;
  readonly credentialId: UserCredentialId;
}

// What a hosted hatch test's root needs: the caller's fetch edge, the hosted name resolving to a public address (any
// other name stays unresolved), and the secret box the credential's key is sealed in.
function hostedHatchOptions(providerFetch: typeof fetch): HarnessOptions {
  const hostedUrl = present(builtinProvider(HOSTED_PROVIDER)?.baseUrl);
  return {
    pluginSpawn: spawn,
    providerFetch,
    networkExecution: {
      resolver: (name) =>
        name === new URL(hostedUrl).hostname ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted address: ${name}`)),
    },
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
  };
}

// A member with the buddy switch on and a metered hosted connection the hatch binds, seeded into a root the test owns.
async function hostedHatchUser(root: ServerTestHarness): Promise<HostedHatchUser> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  const credential = await root.services.credentials.add({ principal, provider: HOSTED_PROVIDER, key: "soul-key" });
  const connection = await root.services.connection.create({
    principal,
    providerId: HOSTED_PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  return { principal, caller, connectionId: connection.id, credentialId: credential.id };
}

test("a hatch cancelled during its soul generation ends on the caller's signal and keeps the canned soul", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The soul call never reaches a completion: the edge holds the request open, so only the abort can end the hatch.
  using replies = finiteReplies("hatch-cancel", []);
  const entered = Promise.withResolvers<void>();
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  // A request that arrives already aborted refuses at once rather than waiting for a signal that will never fire again.
  const abortReason = (): Error => new Error("the held soul was aborted");
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/chat/completions")) {
      entered.resolve();
      return await new Promise<never>((_resolve, reject) => {
        if (request.signal.aborted) {
          reject(abortReason());
          return;
        }
        request.signal.addEventListener("abort", () => reject(abortReason()), { once: true });
      });
    }
    return await provider.execute(request);
  };
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: edge, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  const connectionId = await buddyModel(caller);

  const cancelled = new AbortController();
  const hatch = root.services.buddy.hatch({
    principal,
    form: { grants: [], connectionId, name: "Pip", soul: true },
    signal: cancelled.signal,
  });
  await entered.promise;
  cancelled.abort(new Error("the client went away"));

  // The companion the hatch wrote before the soul call stands; the aborted generation leaves the canned personality
  // rather than a fault, and the verb resolves once the request is no longer read.
  await expect(hatch).resolves.toBeUndefined();
  const companion = await caller.buddy.companion();
  expect(companion.name).toBe("Pip");
  expect(companion.personality).not.toBe("");
});

test("a soul retry cancelled after the first attempt answered still charges that attempt's spend", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The first attempt answers a payload the soul schema refuses, so the turn retries; the retry is held open and only
  // the caller's cancel ends it. The attempt that answered was metered, so its spend must reach the ledger.
  const provider = createCorpusProviderExecution({
    baseUrl: present(builtinProvider(HOSTED_PROVIDER)?.baseUrl),
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: invalidSoul,
  });
  let chatCalls = 0;
  const entered = Promise.withResolvers<void>();
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      chatCalls += 1;
      if (chatCalls > 1) {
        entered.resolve();
        return await new Promise<never>((_resolve, reject) => {
          const cancelled = (): void => reject(new Error("the held retry was aborted"));
          if (request.signal.aborted) {
            cancelled();
            return;
          }
          request.signal.addEventListener("abort", cancelled, { once: true });
        });
      }
    }
    return await provider.execute(request);
  };
  await using root = await createServerHarness(hostedHatchOptions(edge));
  const hosted = await hostedHatchUser(root);

  const cancelled = new AbortController();
  const hatch = root.services.buddy.hatch({
    principal: hosted.principal,
    form: { grants: [], connectionId: hosted.connectionId, name: "Pip", soul: true },
    signal: cancelled.signal,
  });
  await entered.promise;
  cancelled.abort(new Error("the client went away"));
  await expect(hatch).resolves.toBeUndefined();

  // The companion stands on its canned soul, and what the answered attempt spent is on the owner's ledger.
  expect((await hosted.caller.buddy.companion()).personality).not.toBe("");
  expect((await root.services.stats.overview(hosted.principal.userId))?.costUsd).toBe(STEP_USD);
});

test("a hatch cancelled before its soul begins resolves on the canned soul and asks no model", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("hatch-pre-aborted", []);
  let chatCalls = 0;
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      chatCalls += 1;
    }
    return await provider.execute(request);
  };
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: edge, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  const connectionId = await buddyModel(caller);

  const cancelled = new AbortController();
  cancelled.abort(new Error("the client went away before the hatch"));
  await expect(
    root.services.buddy.hatch({ principal, form: { grants: [], connectionId, name: "Pip", soul: true }, signal: cancelled.signal }),
  ).resolves.toBeUndefined();

  // The companion stands on the canned soul, and no model heard of a soul no one was reading.
  expect(chatCalls).toBe(0);
  const companion = await caller.buddy.companion();
  expect(companion.name).toBe("Pip");
  expect(companion.personality).not.toBe("");
});

test("a soul whose model cannot be resolved faults the hatch instead of reading as a cancel", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("hatch-resolve-fault", []);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  const connectionId = await buddyModel(caller);

  // The cancel arm alone forgives a soul: a resolution that fails for any other reason is the caller's fault to see.
  vi.spyOn(root.services.connection, "resolve").mockRejectedValueOnce(new Error("the resolver broke"));
  await expect(
    root.services.buddy.hatch({ principal, form: { grants: [], connectionId, name: "Pip", soul: true }, signal: new AbortController().signal }),
  ).rejects.toThrow("the resolver broke");
  // The buddy the hatch committed before its soul stands with the canned soul; only the call failed.
  expect((await caller.buddy.companion()).name).toBe("Pip");
});

test("a soul retry that faults after the first attempt answered still charges that attempt's spend", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The first attempt answers a payload the soul schema refuses and is metered; the retry then meets the key revoked
  // between attempts, which is a fault, not a provider failure. The answered attempt's spend must still be charged.
  const provider = createCorpusProviderExecution({
    baseUrl: present(builtinProvider(HOSTED_PROVIDER)?.baseUrl),
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: invalidSoul,
  });
  let revoke = async (): Promise<void> => undefined;
  let chatCalls = 0;
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      chatCalls += 1;
      // Revoke after the first attempt resolved its credential, so only the retry's resolve fails.
      if (chatCalls === 1) {
        await revoke();
      }
    }
    return await provider.execute(request);
  };
  await using root = await createServerHarness(hostedHatchOptions(edge));
  const hosted = await hostedHatchUser(root);
  revoke = async (): Promise<void> => {
    await root.services.credentials.markRevokedByUser({ principal: hosted.principal, credentialId: hosted.credentialId });
  };

  const hatch = root.services.buddy.hatch({
    principal: hosted.principal,
    form: { grants: [], connectionId: hosted.connectionId, name: "Pip", soul: true },
    signal: new AbortController().signal,
  });
  await expect(hatch).rejects.toMatchObject({ name: "DomainNoCredentialError" });

  // The companion wrote before the soul call stands on its canned soul; the vanished key does not erase what ran.
  expect((await hosted.caller.buddy.companion()).personality).not.toBe("");
  expect((await root.services.stats.overview(hosted.principal.userId))?.costUsd).toBe(STEP_USD);
});
