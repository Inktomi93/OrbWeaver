// The SQL vector functions the search reads call, registered on every connection. `node:sqlite` ships none, so
// these keep the contract the stored rows and the search SQL were written against:
//   · `vector32(x)`: a raw little-endian f32 blob returns as-is; JSON text such as `'[1, 0.5]'` becomes f32 bytes.
//   · `vector_distance_cos(a, b)`: `f32CosineDistance` from `@orb/kit/vector-math`, bit for bit the distance stored
//     search results were ranked by. A zero-norm vector gives NaN, which SQLite stores as NULL. A width mismatch,
//     a NULL or non-vector argument, or a blob that is not whole f32 values is an error.
//   · A blob of odd length carries libSQL's trailing type byte, which libSQL read as the vector's type: a float32
//     type byte is dropped, any other type is refused.
//   · A refusal fails the statement as libSQL's did, a `DbDriverError` with code `SQLITE_ERROR`. `node:sqlite` hands a
//     function's own throw to the caller unchanged, so the function throws the house shape itself.
// Tier-1-DB esoteric #1 owns the exact-scan ruling these serve.

import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import { f32CosineDistance } from "@orb/kit/vector-math";
import { DbDriverError } from "./errors.ts";

const F32_BYTES = Float32Array.BYTES_PER_ELEMENT;
// libSQL's VECTOR_TYPE_FLOAT32, the trailing byte of an odd-length float32 blob.
const VECTOR_TYPE_FLOAT32 = 1;
// SQLite's primary SQLITE_ERROR, the code libSQL's vector functions failed a statement with.
const SQLITE_ERROR_CODE = 1;

// The f32 data of a vector blob: the blob itself, or the blob without its float32 type byte.
function f32Data(bytes: Uint8Array): Uint8Array {
  const data = bytes.byteLength % 2 === 1 ? withoutTypeByte(bytes) : bytes;
  if (data.byteLength % F32_BYTES !== 0) {
    throw new Error(`vector: a blob of ${bytes.byteLength} bytes is not a float32 vector`);
  }
  return data;
}

function withoutTypeByte(bytes: Uint8Array): Uint8Array {
  const type = bytes.at(-1);
  if (type !== VECTOR_TYPE_FLOAT32) {
    throw new Error(`vector: only float32 vectors are supported; the blob's type byte is ${String(type)}`);
  }
  return bytes.subarray(0, -1);
}

// An aligned zero-copy view, or a copy when the driver's bytes sit at an offset `Float32Array` cannot wrap.
function f32Of(bytes: Uint8Array): Float32Array {
  const data = f32Data(bytes);
  return data.byteOffset % F32_BYTES === 0
    ? new Float32Array(data.buffer, data.byteOffset, data.byteLength / F32_BYTES)
    : new Float32Array(data.slice().buffer);
}

function parseVectorText(text: string): Float32Array {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error("vector: text must be a JSON array of numbers", { cause: error });
  }
  if (!(Array.isArray(parsed) && parsed.every((value): value is number => typeof value === "number"))) {
    throw new Error("vector: text must be a JSON array of numbers");
  }
  return Float32Array.from(parsed);
}

function vectorArgument(value: SQLOutputValue): Float32Array {
  if (value instanceof Uint8Array) {
    return f32Of(value);
  }
  if (typeof value === "string") {
    return parseVectorText(value);
  }
  throw new Error(`vector: unexpected value type: got ${value === null ? "NULL" : typeof value}, expected TEXT or BLOB`);
}

function vector32(value: SQLOutputValue): SQLInputValue {
  if (value instanceof Uint8Array) {
    return f32Data(value);
  }
  const vector = vectorArgument(value);
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
}

function vectorDistanceCos(a: SQLOutputValue, b: SQLOutputValue): SQLInputValue {
  const left = vectorArgument(a);
  const right = vectorArgument(b);
  if (left.length !== right.length) {
    throw new Error(`vector_distance: vectors must have the same length: ${left.length} != ${right.length}`);
  }
  return f32CosineDistance(left, right);
}

function asSqlFunction<Args extends SQLOutputValue[]>(fn: (...args: Args) => SQLInputValue): (...args: Args) => SQLInputValue {
  const wrapped = (...args: Args): SQLInputValue => {
    try {
      return fn(...args);
    } catch (error) {
      // biome-ignore lint/style/useErrorCause: DbDriverError takes the cause in its third argument's options, which the rule does not read.
      throw new DbDriverError(Error.isError(error) ? error.message : String(error), SQLITE_ERROR_CODE, { cause: error });
    }
  };
  // `node:sqlite` registers a function's SQL arity from its `length`, which a rest parameter reads as 0.
  return Object.defineProperty(wrapped, "length", { value: fn.length });
}

/** Register the vector functions on one connection. */
export function registerVectorFunctions(database: DatabaseSync): void {
  database.function("vector32", { deterministic: true }, asSqlFunction(vector32));
  database.function("vector_distance_cos", { deterministic: true }, asSqlFunction(vectorDistanceCos));
}
