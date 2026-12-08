// What the pre-send verdict names when a task would not run right now: nothing bound, a model that cannot carry the
// task, a background task on a row that refuses background work, and the agent runtime with no executable. A row that
// carries the task reads available beside each of them.
// @subject packages/inference/src/resolve/availability.ts
import type { Task } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

test("a task with no binding reads no-connection", async () => {
  await using root = await createRuntimeRoot();
  const principal = await root.principalFor(root.ownerId);
  expect(await root.app.runtime.availability({ signal: new AbortController().signal, principal, task: "chat", reach: "held" })).toEqual({
    available: false,
    cause: "no-connection",
  });
});

test("a model that cannot carry the task reads requirement-unmet, and a background task on a row that refuses background work reads background-refused", async () => {
  await using root = await createRuntimeRoot();
  const principal = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const verdict = async (task: Task, connectionId: UserConnectionId): Promise<unknown> =>
    await root.app.runtime.availability({ signal, principal, task, connectionId, reach: "held" });
  const carrying = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "text-model", capability: generationCapability() });
  expect(await verdict("chat", carrying.connectionId)).toEqual({ available: true });
  expect(await verdict("summarize", carrying.connectionId)).toEqual({ available: true });

  const imageOnly = await wireConnection(root, {
    task: "chat",
    providerId: OPENAI_PROVIDER_ID,
    model: "image-model",
    capability: generationCapability({ output: { maxTokens: { min: 1, max: 8192 }, modalities: ["image"] } }),
  });
  expect(await verdict("chat", imageOnly.connectionId)).toEqual({ available: false, cause: "requirement-unmet" });

  // A row whose model is a vector model cannot serve a chat turn: the resolve refuses it, and the verdict says why.
  const embedder = await wireConnection(root, {
    task: "embed",
    providerId: VLLM_PROVIDER_ID,
    model: "embedder",
    baseUrl: "http://box.local:8080/v1",
    capability: { kind: "embedding", embedding: { dims: 3, maxInputTokens: 2048, mrl: false, instructionAware: false, input: ["text"], output: ["vector"] } },
  });
  expect(await verdict("chat", embedder.connectionId)).toEqual({ available: false, cause: "requirement-unmet" });

  const foreground = await wireConnection(root, {
    task: "chat",
    providerId: OPENAI_PROVIDER_ID,
    model: "foreground-only",
    capability: generationCapability(),
    allowBackground: false,
  });
  expect(await verdict("chat", foreground.connectionId)).toEqual({ available: true });
  expect(await verdict("summarize", foreground.connectionId)).toEqual({ available: false, cause: "background-refused" });
});

test("a background task on a row that refuses background work resolves with a warning naming the task and the row, and a foreground task resolves clean", async () => {
  await using root = await createRuntimeRoot();
  const principal = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const foreground = await wireConnection(root, {
    task: "chat",
    providerId: OPENAI_PROVIDER_ID,
    model: "foreground-only",
    capability: generationCapability(),
    allowBackground: false,
  });
  const resolveAs = (task: Task): Promise<{ readonly warnings: readonly { readonly code: string; readonly message: string }[] }> =>
    root.app.runtime.resolve({ signal, principal, task, connectionId: foreground.connectionId, reach: "held" });
  const refused = await resolveAs("summarize");
  expect(refused.warnings).toEqual([
    {
      code: WARNING_CODE.backgroundTaskDegraded,
      message: '"summarize" is a background task and connection "OpenAI · foreground-only" does not allow background work',
    },
  ]);
  expect((await resolveAs("chat")).warnings).toEqual([]);
});
