// @subject packages/server/src/domain/buddy/verbs/hatch.ts
// The caller's signal is the hatch's cancel: a soul generation the edge holds open ends when the request is aborted, so
// the hatch finishes on the canned soul it already wrote instead of waiting for a model nobody is reading.

import { spawn } from "node:child_process";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
} from "@orb/testkit/node/composed";
import { buddyModel } from "../buddy-model.ts";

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
