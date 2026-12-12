// @subject packages/inference/src/resolve/fact-fold.ts
// A rerank on the openai-compat wire posts the body its server takes, and no server's body stands in for an unstated one
// (inference-model-facts-detail.md standards 3 and 9): a row that states a rerank path and no body reads
// `requirement-unmet` and names the body, so the user is told what to state before anything is sent. Every built-in row
// that states a path states its body, so only a row the user describes can go unmet.
import type { Capability, RerankRequestShape } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, CUSTOM_OPENAI_PROVIDER_ID, RERANK_REQUEST } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const RERANKER: Capability = { kind: "rerank", rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false } };

test("a described server that states a rerank path and no body reads requirement-unmet naming the body, and stating the body clears it", async () => {
  // The server lists the model, so a stated row reads available rather than unreachable.
  await using root = await createRuntimeRoot({
    providerFetch: (): Promise<Response> => Promise.resolve(Response.json({ object: "list", data: [{ id: "vendor/reranker", object: "model" }] })),
  });
  const principal = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const rowStating = (rerankRequest: RerankRequestShape | undefined): ReturnType<typeof wireConnection<"rerank">> =>
    wireConnection(root, {
      task: "rerank",
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      model: "vendor/reranker",
      baseUrl: LOCAL_URL,
      capability: RERANKER,
      declaredFeatures: { rerankPath: "/rerank", ...(rerankRequest === undefined ? {} : { rerankRequest }) },
    });

  const unstated = await rowStating(undefined);
  expect(unstated.requirement).toEqual({ ok: false, missing: ["features.rerankRequest"] });
  expect(await root.app.runtime.availability({ signal, principal, task: "rerank", connectionId: unstated.connectionId, reach: "held" })).toEqual({
    available: false,
    cause: "requirement-unmet",
  });

  const stated = await rowStating(RERANK_REQUEST.textQueryImageDocuments);
  expect(stated.requirement).toEqual({ ok: true });
  expect(await root.app.runtime.availability({ signal, principal, task: "rerank", connectionId: stated.connectionId, reach: "held" })).toEqual({
    available: true,
  });
});

test("every built-in row that states a rerank path states the body its server takes", () => {
  const withPath = BUILTIN_PROVIDERS.filter((provider) => provider.features?.rerankPath !== undefined);
  // The control: the built-in rows do rerank over a path.
  expect(withPath.length).toBeGreaterThan(0);
  expect(withPath.filter((provider) => provider.features?.rerankRequest === undefined).map((provider) => provider.id)).toStrictEqual([]);
});
