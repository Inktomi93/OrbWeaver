// @subject packages/server/src/domain/buddy/verbs/expert-tools.ts
// @subject packages/server/src/domain/buddy/verbs/chat-tools.ts
// @subject packages/server/src/domain/buddy/verbs/drafts.ts
// @subject packages/server/src/entry/compose/buddy-proposal-ops.ts
// What the familiar's chat area can reach (design.md, the Orbweaver expert: it never reads a credential, never sees the
// key form's value, and never calls a connection's test or models endpoint), through the composed root. Every tool the
// production registrar puts in the chat area runs as the registry runs it, for an admin, the widest role a familiar
// drafts for; then the human applies one draft of every kind through their own doors. Every verb of the credentials
// service and the connection service is spied in place, every request is recorded at the HTTP edge and every host-name
// lookup at the resolver. Reds: a chat tool, or a kind's card view or apply, reaching a credential verb, a connection's
// probe or model list, or the network.

import type { AutomationRuleCreateInput } from "@orb/contracts/automation";
import { automationTriggerFor } from "@orb/contracts/automation";
import type { BuddyProposalKind } from "@orb/contracts/buddy";
import { BUDDY_INSTANCE_SETTINGS_TOOL, BUDDY_LINK_SETTING_TOOL, BUDDY_PROPOSAL_KINDS } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { ToolHandlerResult } from "@orb/contracts/tool-use";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { createSeededIds, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { vi } from "vitest";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";

const GRANTS = [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "propose", "settings"] as const satisfies readonly AgentAction[];
// The rule this test creates carries a real creation id; seeded, so the run is the same every time.
const ids = createSeededIds();
// A drafted server whose name spells data: a lookup of it would hand that data to the name's nameserver.
const DRAFTED_HOST = "notes-7c2e.drafted.example";
const SECRETS = { key: "sk-reach-canary-41d7", header: "hdr-reach-canary-0f3a", extra: "extra-reach-canary-9b62" } as const;
const DECLARED = { kind: "generation", server: { detectServer: false } } as const;
const CONNECTION = {
  label: "Notes box",
  providerId: CUSTOM_OPENAI_PROVIDER_ID,
  baseUrl: `https://${DRAFTED_HOST}/v1`,
  model: "notes-model",
  declared: DECLARED,
};
const RULE = {
  name: "Count edits",
  chatId: null,
  trigger: automationTriggerFor("character.updated"),
  predicateCel: 'global.edits != "3"',
  actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
} satisfies Omit<AutomationRuleCreateInput, "creationRequestId" | "timeZone">;

// Each chat-area tool with arguments its real path admits; the rule reads take the row this test creates. The first
// case asserts this table names every tool the production registrar registers, so a new tool fails here until its reach
// is traced.
const toolArgs = (ruleId: string): Readonly<Record<string, Readonly<Record<string, unknown>>>> => ({
  ["find_settings"]: {},
  ["explain_setting"]: { section: "chat", key: "enterSends" },
  ["describe_rule"]: {},
  ["find_rules"]: {},
  ["explain_rule"]: { ruleRef: ruleId },
  ["list_rule_presets"]: {},
  ["check_condition"]: { condition: RULE.predicateCel, global: true },
  ["draft_proposal"]: { kind: "rule", json: JSON.stringify(RULE) },
  [BUDDY_INSTANCE_SETTINGS_TOOL]: { json: JSON.stringify({ changes: [{ key: "promptCacheMinDepth", value: 4 }] }) },
  ["list_pane"]: {},
  [BUDDY_LINK_SETTING_TOOL]: { group: "chat-behavior", sub: "message-handling", setting: "enter-sends" },
  ["connections"]: {},
  ["draft_connection"]: { draft: JSON.stringify(CONNECTION) },
});
// The one kind the table drafts no value of: a settings change, through the general draft tool.
const SETTINGS_DRAFT = { kind: "settings", json: JSON.stringify({ changes: [{ section: "chat", key: "enterSends", value: false }] }) };

type Spied = readonly (readonly [string, { readonly mock: { readonly calls: readonly unknown[] } }])[];

const calledOf = (spied: Spied): readonly string[] => spied.flatMap(([name, spy]) => (spy.mock.calls.length > 0 ? [name] : [])).toSorted();

test("no chat-area tool and no draft kind reaches a credential, a connection's test or model list, or the network", async () => {
  const sent: string[] = [];
  const looked: string[] = [];
  const providerFetch: typeof fetch = (input, init) => {
    sent.push(new Request(input, init).url);
    return Promise.resolve(new Response("not found", { status: 404 }));
  };
  await using root = await createServerHarness({
    providerFetch,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: {
      resolver: (name) => {
        looked.push(name);
        return Promise.resolve([PUBLIC_PEER_ADDRESS]);
      },
    },
  });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const adminId = (await root.actor({ role: "admin" })).id;
  const caller = await root.internalCallerFor(adminId);
  const principal = await root.principalFor(adminId);
  await caller.buddy.hatch({ grants: [...GRANTS], connectionId: await buddyModel(caller) });
  // A keyed connection with a secret header and body field, so a leak has a path to take.
  const key = await caller.credentials.add({ provider: CUSTOM_OPENAI_PROVIDER_ID, key: SECRETS.key });
  await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: key.id,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { ...DECLARED, routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, extras: { ["api_key"]: SECRETS.extra } }] },
    transport: { headers: { ["x-api-key"]: SECRETS.header } },
  });
  // The control: the human's own read holds the secrets the tools must leave out.
  expect(JSON.stringify(await caller.connection.list())).toContain(SECRETS.header);

  // One rule of the caller's own, so explain_rule and find_rules answer rather than refuse; a tool that refused would
  // prove nothing about its reach.
  const created = await caller.automation.createRule({
    ...RULE,
    creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
    timeZone: UTC_TIME_ZONE,
  });
  const ToolArgs = toolArgs(created.id);

  const tools = new Map<string, (args: unknown) => Promise<ToolHandlerResult>>();
  root.services.buddy.registerChatTools((def) => {
    tools.set(def.name, (args) =>
      def.handler(def.argsSchema.parse(args), {
        area: "chat",
        principal,
        chatId: null,
        turnId: null,
        membership: null,
        automationDepth: 0,
        signal: new AbortController().signal,
      }),
    );
  });
  expect([...tools.keys()].toSorted()).toEqual(Object.keys(ToolArgs).toSorted());

  // Every verb of both composed services, spied in place: the buddy's closures call these same objects.
  const credentialsService = root.services.credentials;
  const isCredentialsVerb = (name: string): name is keyof typeof credentialsService => Object.hasOwn(credentialsService, name);
  const credentials: Spied = Object.keys(credentialsService)
    .filter(isCredentialsVerb)
    .map((name) => [name, vi.spyOn(credentialsService, name)] as const);
  const connectionService = root.services.connection;
  const isConnectionVerb = (name: string): name is keyof typeof connectionService => Object.hasOwn(connectionService, name);
  const connection: Spied = Object.keys(connectionService)
    .filter(isConnectionVerb)
    .map((name) => [name, vi.spyOn(connectionService, name)] as const);
  const sentBefore = sent.length;
  const lookedBefore = looked.length;
  const answers: string[] = [];
  for (const [name, args] of Object.entries(ToolArgs)) {
    const run = tools.get(name);
    if (run === undefined) {
      throw new Error(`the registrar registers no ${name}`);
    }
    const answer = await run(args);
    // Each tool ran its real path to an answer, so the absences below are the tools' and not a refusal's.
    expect(answer, name).toMatchObject({ ok: true });
    answers.push(JSON.stringify(answer));
  }
  const settingsDraft = tools.get("draft_proposal");
  expect(await settingsDraft?.(SETTINGS_DRAFT)).toMatchObject({ ok: true });

  expect(calledOf(credentials)).toEqual([]);
  expect(calledOf(connection)).toEqual(["agentCatalog", "checkDraft"]);
  expect(sent.slice(sentBefore)).toEqual([]);
  expect(looked.slice(lookedBefore)).toEqual([]);
  for (const secret of Object.values(SECRETS)) {
    expect(answers.join("\n")).not.toContain(secret);
  }

  // The human reviews one waiting draft of every kind and applies them all through their own doors.
  const review = await caller.buddy.reviewDrafts();
  const kinds = review.drafts.map((draft): BuddyProposalKind => draft.kind).toSorted();
  expect(kinds).toEqual([...BUDDY_PROPOSAL_KINDS].toSorted());
  const draftIds = review.drafts.map((draft) => typeIdSchema(ID_PREFIX.buddyDraft).parse(draft.path));
  expect((await caller.buddy.applyDrafts({ draftIds, timeZone: UTC_TIME_ZONE })).applied).toHaveLength(BUDDY_PROPOSAL_KINDS.length);
  // Applying the connection creates it keyless through the create door, whose address admission looks the host up; it
  // tests nothing and lists no models, so no request leaves the box.
  expect(calledOf(credentials)).toEqual([]);
  expect(calledOf(connection)).toEqual(["agentCatalog", "checkDraft", "create"]);
  expect(looked.slice(lookedBefore)).toContain(DRAFTED_HOST);
  expect(sent.slice(sentBefore)).toEqual([]);
  expect((await caller.connection.list()).filter((row) => row.baseUrl === CONNECTION.baseUrl)).toMatchObject([{ credentialId: null }]);
});
