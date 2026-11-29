// The SQL vector functions every connection registers keep the contract stored rows and search SQL were written
// against: `vector_distance_cos` returns, bit for bit, the distances libSQL returned. `libsql-cosine-distances.json`
// holds seeded synthetic f32 vectors (mulberry32, seed 0x9e3779b9: unit 1024-wide, unnormalized 768-wide, and 4-wide
// extreme magnitudes) with the distance libSQL's `vector_distance_cos(?, vector32(?))` gave each pair, as big-endian
// float64 hex, or null where a float32 norm overflowed and the distance was NaN.
// @subject packages/db/src/client/driver/vector-functions.ts
// @subject packages/kit/src/vector-math/index.ts

import { readFileSync } from "node:fs";
import { createDb } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { ownDb } from "@orb/testkit/node/composed";
import { sql } from "drizzle-orm";
import { z } from "zod";

const hex = z.string().regex(/^(?:[0-9a-f]{2})+$/u);
const fixtureSchema = z.object({
  groups: z.array(
    z.object({
      name: z.string(),
      vectors: z.array(hex),
      pairs: z.array(z.object({ a: z.number().int(), b: z.number().int(), distance: hex.nullable() })),
    }),
  ),
});
const fixture = fixtureSchema.parse(JSON.parse(readFileSync(new URL("./libsql-cosine-distances.json", import.meta.url), "utf8")));

const blob = (text: string): Uint8Array => Buffer.from(text, "hex");
const float64 = (text: string | null): number | null => (text === null ? null : Buffer.from(text, "hex").readDoubleBE(0));
const f32Blob = (values: readonly number[]): Uint8Array => {
  const vector = Float32Array.from(values);
  return new Uint8Array(vector.buffer);
};

test("every recorded pair's distance is the exact float libSQL returned", async () => {
  using owned = ownDb(await createDb(":memory:"));
  const pairs = fixture.groups.flatMap((group) => group.pairs.map((pair) => ({ group, pair })));
  expect(pairs.length).toBeGreaterThan(0);
  for (const { group, pair } of pairs) {
    const [a, b] = [group.vectors[pair.a], group.vectors[pair.b]];
    if (a === undefined || b === undefined) {
      throw new Error(`${group.name}: pair ${String(pair.a)},${String(pair.b)} names a missing vector`);
    }
    const row = await owned.db.get<{ distance: number | null }>(sql`SELECT vector_distance_cos(${blob(a)}, vector32(${blob(b)})) AS distance`);
    expect(Object.is(row.distance, float64(pair.distance)), `${group.name} ${String(pair.a)}-${String(pair.b)}: ${String(row.distance)}`).toBe(true);
  }
});

test("vector32 keeps a blob's bytes and turns JSON text into the same f32 bytes", async () => {
  using owned = ownDb(await createDb(":memory:"));
  const bytes = f32Blob([1, 0.5, -2]);
  const row = await owned.db.get<{ fromText: Uint8Array; fromBlob: Uint8Array }>(
    sql`SELECT vector32('[1, 0.5, -2]') AS fromText, vector32(${bytes}) AS fromBlob`,
  );
  expect(Buffer.from(row.fromText).equals(Buffer.from(bytes))).toBe(true);
  expect(Buffer.from(row.fromBlob).equals(Buffer.from(bytes))).toBe(true);
});

test("a zero vector has no distance, and a width mismatch, a NULL, a number or a partial f32 blob is refused", async () => {
  using owned = ownDb(await createDb(":memory:"));
  const unit = f32Blob([1, 0, 0]);
  expect(await owned.db.get(sql`SELECT vector_distance_cos(${unit}, ${f32Blob([0, 0, 0])}) AS distance`)).toEqual({ distance: null });
  expect(await owned.db.get(sql`SELECT vector_distance_cos(${unit}, ${unit}) AS distance`)).toEqual({ distance: 0 });
  // An odd-length blob's last byte is libSQL's vector type, and only float32 (1) is a vector here.
  const notFloat32 = new Uint8Array([...f32Blob([1, 0, 0]), 2]);
  for (const other of [sql`${f32Blob([1, 0])}`, sql`NULL`, sql`7`, sql`${new Uint8Array([1, 2, 3, 4, 5, 6])}`, sql`${notFloat32}`]) {
    await expect(owned.db.get(sql`SELECT vector_distance_cos(${unit}, ${other}) AS distance`)).rejects.toMatchObject({
      cause: { name: "DbDriverError", code: "SQLITE_ERROR", message: expect.stringMatching(/vector/u) },
    });
  }
  for (const text of ['{"x": 1}', "[1, 2"]) {
    await expect(owned.db.get(sql`SELECT vector32(${text}) AS v`)).rejects.toMatchObject({
      cause: { name: "DbDriverError", code: "SQLITE_ERROR", message: expect.stringMatching(/JSON array of numbers/u) },
    });
  }
});

test("a float32 blob carrying libSQL's trailing type byte reads as the vector without it", async () => {
  using owned = ownDb(await createDb(":memory:"));
  const bytes = f32Blob([1, 0.5, -2]);
  const typed = new Uint8Array([...bytes, 1]);
  const row = await owned.db.get<{ stripped: Uint8Array; distance: number }>(
    sql`SELECT vector32(${typed}) AS stripped, vector_distance_cos(${typed}, ${bytes}) AS distance`,
  );
  expect(Buffer.from(row.stripped).equals(Buffer.from(bytes))).toBe(true);
  expect(row.distance).toBe(0);
});
