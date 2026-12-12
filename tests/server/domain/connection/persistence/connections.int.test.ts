// @subject packages/server/src/domain/connection/persistence/connections.ts
// @subject packages/server/src/domain/connection/verbs/connections.ts
// @subject packages/inference/src/resolve/resolve-task.ts
// @subject packages/inference/src/roles/runtime-reads.ts

import { CONNECTION_OP_CODES, connectionNotFoundMessage, modelIdSchema, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { sql } from "drizzle-orm";
import { vi } from "vitest";
import { STORED_CONNECTION_UNREADABLE_MESSAGE } from "#server/domain/connection/contract/stored-copy.ts";
import { STORED_CONFIG_UNREADABLE } from "#server/primitives/stored-config/index.ts";

const STORED_CANARY = "private-connection-canary";
const OWNER_MISMATCH_EVENT = "connection_owner_mismatch";

const CONNECTION_INPUT = {
  providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
  credentialId: null,
  baseUrl: null,
  model: modelIdSchema.parse("openai/gpt-6-luna"),
};

test("owned invalid shapes and malformed bytes refuse before a read-derived update can overwrite them", async ({ db, ownerCaller }) => {
  const row = await ownerCaller.connection.create(CONNECTION_INPUT);
  // Positive control: the row reads before its bytes are damaged, so each refusal below is the damage and nothing else.
  await expect(ownerCaller.connection.get({ connectionId: row.id })).resolves.toMatchObject({ id: row.id, label: row.label });
  const intact = await db.get<{ transport: string | null }>(sql`select transport from user_connections where id = ${row.id}`);
  for (const raw of ['{"headers":{"authorization":42}}', "{", `{"headers":{"authorization":"${STORED_CANARY}"},"broken":`]) {
    await db.run(sql`update user_connections set transport = ${raw} where id = ${row.id}`);
    await expect(ownerCaller.connection.update({ connectionId: row.id, patch: { label: "must not land" } })).toThrowTRPCError("BAD_REQUEST");
    expect(await db.get<{ label: string; transport: string }>(sql`select label, transport from user_connections where id = ${row.id}`)).toEqual({
      label: row.label,
      transport: raw,
    });
    let refusal: Error | undefined;
    try {
      await ownerCaller.connection.get({ connectionId: row.id });
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }
      refusal = error;
    }
    expect(refusal).toMatchObject({
      message: STORED_CONNECTION_UNREADABLE_MESSAGE,
      cause: { code: STORED_CONFIG_UNREADABLE, detail: undefined },
    });
    expect(present(refusal).cause).not.toHaveProperty("cause");
    expect(JSON.stringify(refusal)).not.toContain(STORED_CANARY);
  }
  // Positive control: restoring the original bytes makes the same read answer again, so the refusals were the stored bytes.
  await db.run(sql`update user_connections set transport = ${intact.transport} where id = ${row.id}`);
  await expect(ownerCaller.connection.get({ connectionId: row.id })).resolves.toMatchObject({ id: row.id });
  await ownerCaller.connection.remove({ connectionId: row.id });
  await expect(ownerCaller.connection.get({ connectionId: row.id })).toThrowTRPCError("BAD_REQUEST");
  expect(await db.all(sql`select id from user_connections where id = ${row.id}`)).toHaveLength(0);
});

test("a chat read with nothing bound for chat refuses with the coded no-model reason, through both doors the editor reads", async ({ ownerCaller }) => {
  const preset = await ownerCaller.preset.create({ name: "No chat model", kind: "generation" });
  const noModel = { code: "BAD_REQUEST", cause: { code: CONNECTION_OP_CODES.roleModelUnset } };
  await expect(ownerCaller.connection.resolveChatCapability()).rejects.toMatchObject(noModel);
  await expect(ownerCaller.preset.resolveEffective({ id: preset.id })).rejects.toMatchObject(noModel);
  // Positive control: once a model is bound, the same read answers.
  const own = await ownerCaller.connection.create(CONNECTION_INPUT);
  await ownerCaller.connection.setBinding({ task: "chat", connectionId: own.id });
  await expect(ownerCaller.connection.resolveChatCapability()).resolves.toMatchObject({ capability: { kind: "generation" } });
});

test("foreign malformed bytes still reach the mismatch event, never decoding or exposing the foreign row", async ({
  db,
  app,
  harness,
  ownerCaller,
  otherCaller,
}) => {
  const otherId = (await otherCaller.sessions.me()).userId;
  const own = await ownerCaller.connection.create(CONNECTION_INPUT);
  const foreign = await otherCaller.connection.create({ ...CONNECTION_INPUT, label: "foreign-connection-marker" });
  const foreignRefusal = {
    code: "BAD_REQUEST",
    message: connectionNotFoundMessage(foreign.id, String.raw),
    cause: { code: CONNECTION_OP_CODES.notFound },
  };
  await expect(ownerCaller.connection.get({ connectionId: foreign.id })).rejects.toMatchObject(foreignRefusal);
  const binding = await ownerCaller.connection.setBinding({ task: "chat", connectionId: own.id });
  await db.run(sql`update connection_bindings set connection_id = ${foreign.id} where id = ${binding.id}`);
  await db.run(sql`update user_connections set transport = '{' where id = ${foreign.id}`);

  using security = vi.spyOn(harness.logger, "warn");
  // A role read names no row, so a binding to a stranger's row answers as a role with no model, naming no id at all.
  const roleRefusal: unknown = await ownerCaller.connection.resolveChatCapability().catch((error: unknown) => error);
  expect(roleRefusal).toMatchObject({ code: "BAD_REQUEST", cause: { code: CONNECTION_OP_CODES.roleModelUnset } });
  expect(roleRefusal).not.toMatchObject({ message: expect.stringContaining(foreign.id) });
  const mismatchEvents = (): (readonly unknown[])[] =>
    security.mock.calls.filter((call: readonly unknown[]) => {
      const fields = call[0];
      return typeof fields === "object" && fields !== null && "event" in fields && fields.event === OWNER_MISMATCH_EVENT;
    });
  const expectedEvent = [
    { security: true, event: OWNER_MISMATCH_EVENT, task: "chat", connectionId: foreign.id, funder: harness.ownerId, owner: otherId },
    "security: connection_owner_mismatch",
  ];
  expect(mismatchEvents()).toEqual([expectedEvent]);

  const principal = await harness.principalFor(harness.ownerId);
  await expect(app.runtime.capabilities.for({ reach: "full", signal: new AbortController().signal, connectionId: foreign.id, principal })).rejects.toThrow(
    connectionNotFoundMessage(foreign.id, String.raw),
  );
  await expect(ownerCaller.connection.get({ connectionId: foreign.id })).rejects.toMatchObject(foreignRefusal);
  await expect(ownerCaller.connection.remove({ connectionId: foreign.id })).toThrowTRPCError("BAD_REQUEST");
  expect((await ownerCaller.connection.get({ connectionId: own.id })).id).toBe(own.id);
  expect(await db.get<{ label: string; transport: string }>(sql`select label, transport from user_connections where id = ${foreign.id}`)).toEqual({
    label: "foreign-connection-marker",
    transport: "{",
  });
  await otherCaller.connection.remove({ connectionId: foreign.id });
  await expect(ownerCaller.connection.get({ connectionId: foreign.id })).rejects.toMatchObject(foreignRefusal);
  expect(await db.all(sql`select id from user_connections where id = ${foreign.id}`)).toHaveLength(0);
  expect(mismatchEvents()).toEqual([expectedEvent]);
  expect(await db.get(sql`select connection_id as connectionId from connection_bindings where id = ${binding.id}`)).toEqual({ connectionId: null });
});
