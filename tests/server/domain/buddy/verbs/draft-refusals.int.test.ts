// @subject packages/server/src/domain/buddy/verbs/drafts.ts
// @subject packages/server/src/domain/buddy/verbs/approval.ts
// @subject packages/server/src/entry/compose/buddy-proposal-ops.ts
// @subject packages/server/src/domain/automation/verbs/check-rule.ts
// A draft the user's own door would refuse never reaches a card (design.md, the Orbweaver expert), through the composed
// root and the tRPC door. Each kind is judged by the door the user applies it through: a settings change and an
// instance settings change by their kind's parse, a rule and its CEL condition by the rule door's own checks as the
// human, a connection by the create door's rules that read no network. A refused draft is never stored and its refusal
// names the reason; the same kind admitted by the same human waits as one card. A session's rule file the rule door
// refuses is an issue on the screen, never a card. Reds: the rule card's view admitting whatever the rule schema
// admits; the draft write storing what only the card's view refuses.

import { automationTriggerFor } from "@orb/contracts/automation";
import type { BuddyProposalKind } from "@orb/contracts/buddy";
import { BUDDY_PROPOSAL_KINDS, BUDDY_REFUSAL_SUBJECT, BUDDY_RULE_PROPOSALS_DIR } from "@orb/contracts/buddy";
import type { AgentAction, Principal, UserRole } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, seedChat } from "@orb/testkit/node/composed";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";

const GRANTS = [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "propose", "settings"] as const satisfies readonly AgentAction[];

// A rule with no chat that watches a library event and keeps a count in the user's own globals: the rule door admits it.
const RULE = {
  name: "Count edits",
  chatId: null,
  trigger: automationTriggerFor("character.updated"),
  predicateCel: 'global.edits != "3"',
  actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
};
const settings = (key: string, value: unknown): object => ({ changes: [{ section: "chat", key, value }] });
const instance = (key: string, value: unknown): object => ({ changes: [{ key, value }] });
const DECLARED = { kind: "generation", server: { detectServer: false } } as const;
const CONNECTION = {
  label: "Notes box",
  providerId: CUSTOM_OPENAI_PROVIDER_ID,
  baseUrl: "https://models.example/v1",
  model: "notes-model",
  declared: DECLARED,
};

// The roles a minted account holds; the owner is the root's own account.
type MemberRole = Exclude<UserRole, "owner">;

interface Drafter {
  readonly role: MemberRole;
  readonly value: object;
}

interface DraftCase {
  readonly why: string;
  readonly refused: Drafter;
  /** The refusal's one issue. */
  readonly issue: string;
  /** The same kind admitted, so the refusal above is the reason's and not the kind's. */
  readonly admitted: Drafter;
}

const asUser = (value: object): Drafter => ({ role: "user", value });
const asAdmin = (value: object): Drafter => ({ role: "admin", value });

const CASES: { readonly [K in BuddyProposalKind]: readonly DraftCase[] } = {
  settings: [
    {
      why: "a setting outside the allowlist",
      refused: asUser(settings("runCardScripts", true)),
      issue: `draft: ${BUDDY_REFUSAL_SUBJECT} may not propose chat.runCardScripts`,
      admitted: asUser(settings("enterSends", false)),
    },
    {
      why: "a value the setting would heal into another",
      refused: asUser(settings("smoothStreamCps", -5)),
      issue: "draft: chat.smoothStreamCps cannot hold -5",
      admitted: asUser(settings("enterSends", false)),
    },
  ],
  rule: [
    {
      why: "a rule with no action",
      refused: asUser({ ...RULE, actions: [] }),
      issue: "draft: actions: Too small: expected array to have >=1 items",
      admitted: asUser(RULE),
    },
    {
      why: "a rule with no chat that watches a chat event",
      refused: asUser({ ...RULE, trigger: automationTriggerFor("turnCompleted") }),
      issue:
        "draft: an owner-global rule can only watch library events, not chat events like 'turnCompleted' — a global rule has no room whose events it could be listening to",
      admitted: asUser(RULE),
    },
    {
      why: "a CEL condition that does not parse",
      refused: asUser({ ...RULE, predicateCel: "global.edits ==" }),
      issue: "draft: predicate does not parse",
      admitted: asUser(RULE),
    },
    {
      why: "a CEL condition that reads a room's state on a rule with no room",
      refused: asUser({ ...RULE, predicateCel: 'vars.mood == "calm"' }),
      issue: "draft: a global rule's condition cannot read 'vars'",
      admitted: asUser(RULE),
    },
  ],
  instanceSettings: [
    {
      why: "an instance setting for a human who is not an admin",
      refused: asUser(instance("promptCacheMinDepth", 4)),
      issue: "draft: instance settings are an admin's to change, and your user is not an admin",
      admitted: asAdmin(instance("promptCacheMinDepth", 4)),
    },
    {
      why: "an instance setting in a security class",
      refused: asAdmin(instance("logLevel", "debug")),
      issue: `draft: ${BUDDY_REFUSAL_SUBJECT} never proposes logLevel: observability`,
      admitted: asAdmin(instance("promptCacheMinDepth", 4)),
    },
  ],
  connection: [
    {
      why: "a connection that names a key",
      refused: asUser({ ...CONNECTION, apiKey: "sk-typed-by-the-familiar" }),
      issue: 'draft: (file): Unrecognized key: "apiKey"',
      admitted: asUser(CONNECTION),
    },
    {
      why: "a connection on a provider the registry does not hold",
      refused: asUser({ ...CONNECTION, providerId: "no-such-provider" }),
      issue: 'draft: "no-such-provider" is not a registered provider.',
      admitted: asUser(CONNECTION),
    },
  ],
};

const TABLE = BUDDY_PROPOSAL_KINDS.flatMap((kind) => CASES[kind].map((row) => ({ kind, ...row })));

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Written = Awaited<ReturnType<ServerTestHarness["services"]["buddy"]["writeDraft"]>>;

interface Buddy {
  readonly caller: Caller;
  readonly principal: Principal;
  /** Writes a draft as the host's draft op does for a chat-area tool of this buddy. */
  readonly draft: (kind: BuddyProposalKind, value: object) => Promise<Written>;
}

// A human holding `role` with a hatched buddy that holds every proposal grant.
async function buddyOf(root: ServerTestHarness, role: MemberRole): Promise<Buddy> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const userId = (await root.actor({ role })).id;
  const caller = await root.internalCallerFor(userId);
  await caller.buddy.hatch({ grants: [...GRANTS], connectionId: await buddyModel(caller) });
  const principal = await root.principalFor(userId);
  return { caller, principal, draft: (kind, value) => root.services.buddy.writeDraft({ principal, kind, value }) };
}

test.for(TABLE)("a $kind draft is refused for $why, never stored, and the same kind admitted waits as one card", async ({ kind, refused, issue, admitted }) => {
  await using root = await createServerHarness();
  const refusing = await buddyOf(root, refused.role);
  expect(await refusing.draft(kind, refused.value)).toEqual({ kind: "refused", issues: [expect.stringContaining(issue)] });
  expect(await refusing.caller.buddy.reviewDrafts()).toEqual({ drafts: [], issues: [] });

  const admitting = refused.role === admitted.role ? refusing : await buddyOf(root, admitted.role);
  expect(await admitting.draft(kind, admitted.value)).toMatchObject({ kind: "stored" });
  expect(await admitting.caller.buddy.reviewDrafts()).toMatchObject({ drafts: [{ kind }], issues: [] });
});

test("a rule draft in a chat its human does not host is refused as a chat it cannot find, and the same rule in their own chat waits", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root, "user");
  const ownersChat = (await seedChat(root, { principal: await root.principalFor(root.ownerId), characterIds: [] })).view.chat.id;
  const ownChat = (await seedChat(root, { principal: buddy.principal, characterIds: [] })).view.chat.id;
  // A room rule may read the room's own state, so the condition is no reason to refuse it.
  const roomRule = (chatId: string): object => ({ ...RULE, chatId, trigger: automationTriggerFor("turnCompleted"), predicateCel: 'vars.mood == "calm"' });

  expect(await buddy.draft("rule", roomRule(ownersChat))).toEqual({ kind: "refused", issues: [expect.stringContaining("draft: Could not find the chat")] });
  expect(await buddy.caller.buddy.reviewDrafts()).toEqual({ drafts: [], issues: [] });

  expect(await buddy.draft("rule", roomRule(ownChat))).toMatchObject({ kind: "stored" });
  expect(await buddy.caller.buddy.reviewDrafts()).toMatchObject({ drafts: [{ kind: "rule", view: { chatId: ownChat } }], issues: [] });
});

const writeFile = (path: string, value: object): string => `mkdir -p "$(dirname /work/${path})" && printf '%s' '${JSON.stringify(value)}' > /work/${path}`;
const rulePath = (name: string): string => `${BUDDY_RULE_PROPOSALS_DIR}${name}.json`;

test("a session's rule files the rule door refuses are issues on the screen, never cards, beside a rule it admits", async () => {
  await using root = await createServerHarness();
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const userId = (await root.actor()).id;
  const caller = await root.internalCallerFor(userId);
  await caller.buddy.hatch({ grants: [...GRANTS], connectionId: await buddyModel(caller) });
  const { id: sessionId } = await caller.buddy.startSession({ name: "rules" });
  const script = [
    writeFile(rulePath("count"), RULE),
    writeFile(rulePath("room-state"), { ...RULE, predicateCel: 'vars.mood == "calm"' }),
    writeFile(rulePath("chat-event"), { ...RULE, trigger: automationTriggerFor("turnCompleted") }),
  ].join(" && ");
  expect(await root.services.buddy.runWorkbench({ principal: await root.principalFor(userId), sessionId, script })).toMatchObject({
    kind: "finished",
    exitCode: 0,
  });

  const screen = await caller.buddy.reviewSession({ sessionId });
  expect(screen.proposals).toMatchObject([{ kind: "rule", path: rulePath("count"), view: { name: RULE.name } }]);
  expect(screen.pin.items.map((item) => item.path)).toEqual([rulePath("count")]);
  expect(screen.issues).toEqual([
    expect.stringMatching(new RegExp(`^${rulePath("chat-event")}: an owner-global rule can only watch library events`, "u")),
    expect.stringMatching(new RegExp(`^${rulePath("room-state")}: a global rule's condition cannot read 'vars'`, "u")),
  ]);
});
