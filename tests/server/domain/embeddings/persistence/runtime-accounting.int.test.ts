// The executor writes and settles one embedding_calls row per completed batch under its owned connection, and
// a failed append or settlement keeps both causes without buying the embedding.
// @subject packages/inference/src/roles/executor.ts
// @subject packages/server/src/domain/embeddings/verbs/record-usage.ts

import type { DbStatement } from "@orb/db";
import { embeddingCalls } from "@orb/db";
import { expect } from "@orb/testkit/node";
import { eq } from "drizzle-orm";
import { vi } from "vitest";
import { FUNDING_MODEL, fundingConnection, test } from "../verbs/runtime-funding.fixtures.ts";

const APPEND_WRITE = 'insert into "embedding_calls"';
const SETTLEMENT_WRITE = 'update "embedding_calls" set ';

function statementSql(statement: DbStatement | string): string {
  return typeof statement === "string" ? statement : statement.sql;
}

test("the real executor attributes and settles each completed embedding batch under its owned connection", async ({
  app,
  harness,
  db,
  ownerCaller,
  fundingProvider,
}) => {
  const connection = await fundingConnection({ reach: "full", ownerCaller, harness, task: "embed" });
  const result = await app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "banana" });
  expect(result.vectors).toEqual([new Float32Array([1, 0, 0])]);
  expect(fundingProvider.calls).toEqual(["/v1/embeddings"]);
  expect(await db.select().from(embeddingCalls).where(eq(embeddingCalls.connectionId, connection.connectionId))).toMatchObject([
    {
      ownerId: harness.ownerId,
      connectionId: connection.connectionId,
      provider: connection.providerId,
      model: FUNDING_MODEL,
      wire: connection.wire,
      task: "embed",
      inputCount: 1,
      promptTokens: 1,
      outcome: "completed",
    },
  ]);
});

test("durable batch append and settlement failures retain both causes without buying the embedding twice", async ({
  app,
  harness,
  db,
  ownerCaller,
  fundingProvider,
  fundingDriver,
}) => {
  const connection = await fundingConnection({ reach: "full", ownerCaller, harness, task: "embed" });
  const client = fundingDriver.client;
  if (client === null) {
    throw new Error("the native database client was not observed");
  }
  const appendError = new Error("controlled durable append refusal");
  const settlementError = new Error("controlled durable settlement refusal");
  const batch = client.batch.bind(client);
  const execute = client.execute.bind(client);
  const failedSettlementArgs: DbStatement["args"][] = [];
  using append = vi.spyOn(client, "batch").mockImplementation((statements) => {
    if (statements.some((statement) => statementSql(statement).startsWith(APPEND_WRITE))) {
      return Promise.reject(appendError);
    }
    return batch(statements);
  });
  using settle = vi.spyOn(client, "execute").mockImplementation((statement) => {
    if (statementSql(statement).startsWith(SETTLEMENT_WRITE)) {
      failedSettlementArgs.push(typeof statement === "string" ? undefined : statement.args);
      return Promise.reject(settlementError);
    }
    return execute(statement);
  });
  const failure = await app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "banana" }).then(
    () => {
      throw new Error("the controlled durable failures unexpectedly succeeded");
    },
    (error: unknown) => {
      if (!(error instanceof AggregateError)) {
        throw error;
      }
      return error;
    },
  );
  expect(failure.cause).toBe(appendError);
  expect(failure.errors).toHaveLength(2);
  expect(failure.errors[0]).toBe(appendError);
  expect(failure.errors[1] instanceof Error && failure.errors[1].cause === settlementError).toBe(true);
  expect(append.mock.calls.filter(([statements]) => statements.some((statement) => statementSql(statement).startsWith(APPEND_WRITE)))).toHaveLength(1);
  const settlements = settle.mock.calls.filter(([statement]) => statementSql(statement).startsWith(SETTLEMENT_WRITE));
  expect(settlements).toHaveLength(1);
  expect(failedSettlementArgs[0]).toEqual(expect.arrayContaining(["failed", harness.ownerId]));
  expect(fundingProvider.calls).toEqual(["/v1/embeddings"]);
  expect(await db.select().from(embeddingCalls).where(eq(embeddingCalls.connectionId, connection.connectionId))).toEqual([]);
});

test("the real executor records a rerank call's usage like an embedding batch", async ({ app, harness, db, ownerCaller, fundingProvider }) => {
  const connection = await fundingConnection({ reach: "full", ownerCaller, harness, task: "rerank" });
  const result = await app.runtime.executor.rerank({
    signal: new AbortController().signal,
    connection,
    query: "control",
    documents: [
      { id: "first", text: "control" },
      { id: "second", text: "another" },
    ],
  });
  expect(result.hits.length).toBeGreaterThan(0);
  expect(fundingProvider.calls).toEqual(["/v1/rerank"]);
  expect(await db.select().from(embeddingCalls).where(eq(embeddingCalls.connectionId, connection.connectionId))).toMatchObject([
    { ownerId: harness.ownerId, provider: connection.providerId, model: FUNDING_MODEL, task: "rerank", inputCount: 2, totalTokens: 1, outcome: "completed" },
  ]);
});
