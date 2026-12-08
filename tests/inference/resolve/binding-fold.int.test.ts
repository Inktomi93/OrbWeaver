// Which connection a turn's binding fold lands on, through bindings the product saves: the actor's own binding for the
// task first, then the funder's, and nothing after: the fold ends at the funder's rows. A task that is not routable folds
// through the one it rides, an owner-scoped task ignores the actor, and a binding whose connection is gone reads as
// unbound, so the fold goes on.
// @subject packages/inference/src/resolve/precedence.ts
import type { BindingActor, Capability, Task } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { UserConnectionId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { seedAutomationRule, seedInstalledPlugin } from "@orb/testkit/node/composed";
import { strToU8, zipSync } from "fflate";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

const signal = new AbortController().signal;

const RERANKER: Capability = { kind: "rerank", rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false } };

// `llm.quiet` is the capability whose grant binding the product routes: it folds the summarize task.
const MANIFEST = pluginManifestSchema.parse({
  id: "binding-fold-control",
  name: "Binding fold control",
  description: "A plugin the actor hop folds a grant binding for.",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  capabilities: ["llm.quiet"],
});

/** A summarize-capable row the owner holds; the model names it in the failure message. */
function summarizeRow(root: ServerTestHarness, model: string): Promise<UserConnectionId> {
  return wireConnection(root, {
    task: "summarize",
    providerId: OPENAI_PROVIDER_ID,
    model,
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" },
  }).then((resolved) => resolved.connectionId);
}

function rerankRow(root: ServerTestHarness, model: string): Promise<UserConnectionId> {
  return wireConnection(root, { task: "rerank", providerId: OPENROUTER_PROVIDER_ID, model, capability: RERANKER }).then((resolved) => resolved.connectionId);
}

/** The two actors an owner can bind a task for besides themselves, each saved by its production verb. */
async function seedActors(root: ServerTestHarness): Promise<{ readonly rule: BindingActor; readonly plugin: BindingActor }> {
  const principal = await root.principalFor(root.ownerId);
  const rule = await seedAutomationRule(root, {
    principal,
    chatId: null,
    name: "Bound to a summarizer",
    trigger: { bus: "domain", type: "character.updated" },
    timeZone: UTC_TIME_ZONE,
    actions: [{ type: "set_variable", scope: "global", key: "bound", op: "inc" }],
  });
  const installed = await seedInstalledPlugin(root, {
    caller: principal,
    bundle: zipSync({ [PLUGIN_MANIFEST_ENTRY]: strToU8(JSON.stringify(MANIFEST)), [PLUGIN_MAIN_ENTRY]: strToU8("orb.host(1);") }),
    grant: [],
  });
  return { rule: { kind: "automation-rule", ruleId: rule.id }, plugin: { kind: "plugin-grant", pluginId: installed.outcome.id } };
}

/** The connection a resolve lands on for the owner, in the context of `actor` when one is named. */
async function landedOn(root: ServerTestHarness, task: Task, actor?: BindingActor): Promise<UserConnectionId> {
  const { resolved } = await root.app.runtime.resolve({
    signal,
    principal: await root.principalFor(root.ownerId),
    task,
    reach: "held",
    ...(actor === undefined ? {} : { actor }),
  });
  return resolved.connectionId;
}

test("the actor's binding for the task wins over the funder's, whichever kind of actor it is, and the funder's wins without an actor", async () => {
  await using root = await createRuntimeRoot();
  const principal = await root.principalFor(root.ownerId);
  const { rule, plugin } = await seedActors(root);
  const funderRow = await summarizeRow(root, "funder-model");
  const ruleRow = await summarizeRow(root, "rule-model");
  const pluginRow = await summarizeRow(root, "plugin-model");
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: funderRow });
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: ruleRow, actor: rule });
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: pluginRow, actor: plugin });

  expect(await landedOn(root, "summarize", rule)).toBe(ruleRow);
  expect(await landedOn(root, "summarize", plugin)).toBe(pluginRow);
  // Control: the same turn with no actor in context folds to the funder's own binding.
  expect(await landedOn(root, "summarize")).toBe(funderRow);
});

test("an actor with no binding falls to the funder's, and the funder's rows are where the fold ends", async () => {
  await using root = await createRuntimeRoot();
  const principal = await root.principalFor(root.ownerId);
  const { plugin } = await seedActors(root);
  const funderRow = await summarizeRow(root, "funder-model");
  await expect(landedOn(root, "summarize", plugin)).rejects.toMatchObject({ name: "NoConnectionError" });
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: funderRow });
  expect(await landedOn(root, "summarize", plugin)).toBe(funderRow);
  // The funder's unbind is the end: no born default stands behind it.
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: null });
  await expect(landedOn(root, "summarize", plugin)).rejects.toMatchObject({ name: "NoConnectionError" });
});

test("a binding whose connection is gone reads as unbound, so the fold goes on to the next hop", async () => {
  await using root = await createRuntimeRoot();
  const principal = await root.principalFor(root.ownerId);
  const { plugin } = await seedActors(root);
  const funderRow = await summarizeRow(root, "funder-model");
  const actorRow = await summarizeRow(root, "plugin-model");
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: funderRow });
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: actorRow, actor: plugin });
  expect(await landedOn(root, "summarize", plugin)).toBe(actorRow);

  await root.services.connection.remove({ principal, connectionId: actorRow });
  expect(await landedOn(root, "summarize", plugin)).toBe(funderRow);
  // The funder's own row gone leaves nothing to fold to.
  await root.services.connection.remove({ principal, connectionId: funderRow });
  await expect(landedOn(root, "summarize", plugin)).rejects.toMatchObject({ name: "NoConnectionError" });
});

test("a task that is not routable folds through the binding of the task it rides, for the actor and the funder", async () => {
  await using root = await createRuntimeRoot();
  const principal = await root.principalFor(root.ownerId);
  const { plugin } = await seedActors(root);
  const funderRow = await summarizeRow(root, "funder-model");
  const actorRow = await summarizeRow(root, "plugin-model");
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: funderRow });
  expect(await landedOn(root, "structured", plugin)).toBe(funderRow);
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: actorRow, actor: plugin });
  expect(await landedOn(root, "structured", plugin)).toBe(actorRow);
  expect(await landedOn(root, "structured")).toBe(funderRow);
});

test("an owner-scoped task ignores the actor: an owner has one vector space", async () => {
  await using root = await createRuntimeRoot();
  const principal = await root.principalFor(root.ownerId);
  const { rule } = await seedActors(root);
  const funderRow = await rerankRow(root, "vendor/funder-reranker");
  const actorRow = await rerankRow(root, "vendor/actor-reranker");
  await root.services.connection.setBinding({ principal, task: "rerank", connectionId: funderRow });
  await root.services.connection.setBinding({ principal, task: "rerank", connectionId: actorRow, actor: rule });
  expect(await landedOn(root, "rerank", rule)).toBe(funderRow);
});
