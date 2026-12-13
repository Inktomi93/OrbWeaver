// A codemod's plan file, read from the target and checked field by field, so every plan refuses a bad value with one
// message shape: `<file>: <where> must be <what>`, `<where>` a path such as `[2].sites[0]`.

import { files } from "codemod/files";
import { readMember } from "../../floor/instrument/member.ts";

/** A plan value that is not what its reader expects. */
export class PlanError extends Error {
  readonly at: string;
  readonly expected: string;

  constructor(at: string, expected: string, options: { readonly file?: string; readonly cause?: unknown } = {}) {
    const { file, cause } = options;
    super(`${file === undefined ? "" : `${file}: `}${at === "" ? "the plan" : at} must be ${expected}`, { cause });
    this.name = "PlanError";
    this.at = at;
    this.expected = expected;
  }
}

/** Reads one plan value at a path, or throws a {@link PlanError}. */
export type PlanReader<T> = (value: unknown, at: string) => T;

/** The path of a member below `at`. */
export const memberAt = (at: string, key: string): string => (at === "" ? key : `${at}.${key}`);

export const planString: PlanReader<string> = (value, at) => {
  if (typeof value !== "string") {
    throw new PlanError(at, "a string");
  }
  return value;
};

/** A string with text in it: a name or a reason that an empty string would leave unsaid. */
export const planText: PlanReader<string> = (value, at) => {
  const text = planString(value, at);
  if (text === "") {
    throw new PlanError(at, "a non-empty string");
  }
  return text;
};

export const planNumber: PlanReader<number> = (value, at) => {
  if (typeof value !== "number") {
    throw new PlanError(at, "a number");
  }
  return value;
};

/** A list whose entries each pass `entry`. */
export function planList<T>(entry: PlanReader<T>): PlanReader<readonly T[]> {
  return (value, at) => {
    if (!Array.isArray(value)) {
      throw new PlanError(at, "a list");
    }
    return value.map((each: unknown, index) => entry(each, `${at}[${String(index)}]`));
  };
}

export const planStrings: PlanReader<readonly string[]> = planList(planString);

/** A `["from", "to"]` pair of strings. */
export const planPair: PlanReader<readonly [string, string]> = (value, at) => {
  const pair = planStrings(value, at);
  const [first, second] = pair;
  if (pair.length !== 2 || first === undefined || second === undefined) {
    throw new PlanError(at, "a pair of two strings");
  }
  return [first, second];
};

/** Whether a parsed value is a JSON object: neither null nor a list. */
export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => value !== null && typeof value === "object" && !Array.isArray(value);

/** Whether a parsed value is a list of strings. */
export const isStringList = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every((each) => typeof each === "string");

/** An object, whose members a reader takes with {@link planField}. */
export const planObject: PlanReader<Readonly<Record<string, unknown>>> = (value, at) => {
  if (!isRecord(value)) {
    throw new PlanError(at, "an object");
  }
  return value;
};

/** An object of any keys whose every value passes `entry`, as a map in the object's order. */
export function planEntries<T>(entry: PlanReader<T>): PlanReader<ReadonlyMap<string, T>> {
  return (value, at) => {
    const record = planObject(value, at);
    return new Map(Object.keys(record).map((key) => [key, entry(record[key], memberAt(at, key))]));
  };
}

/**
 * A keyed plan, `[{ "site": "<site key>", ...payload }]`, as a map from each site key to what `payload` reads of its
 * entry; a plan of declarations names its key `row`. A key listed twice is refused: two entries for one site cannot
 * both apply.
 */
export function planSites<T>(payload: (record: Readonly<Record<string, unknown>>, at: string) => T, field = "site"): PlanReader<ReadonlyMap<string, T>> {
  return (value, at) => {
    const sites = new Map<string, T>();
    planList((entry, where) => {
      const record = planObject(entry, where);
      const site = planField(record, where, field, planString);
      if (sites.has(site)) {
        throw new PlanError(`${where}.${field}`, `a key no other entry lists (${site})`);
      }
      sites.set(site, payload(record, where));
      return site;
    })(value, at);
    return sites;
  };
}

/** The member `key` of a plan object, read by `reader`. */
export function planField<T>(record: object, at: string, key: string, reader: PlanReader<T>): T {
  return reader(readMember(record, key), memberAt(at, key));
}

/** A plan object read for its member `key` alone: `{ "moves": ... }` read as its moves. */
export function planMember<T>(key: string, reader: PlanReader<T>): PlanReader<T> {
  return (value, at) => planField(planObject(value, at), at, key, reader);
}

/** The member `key` of a plan object, read by `reader`, or undefined when the object leaves it out. */
export function optionalField<T>(record: object, at: string, key: string, reader: PlanReader<T>): T | undefined {
  const value = readMember(record, key);
  return value === undefined ? undefined : reader(value, memberAt(at, key));
}

/** JSON `text` parsed and read by `reader`; any bad value throws one message, naming `file` when given. */
export function parsePlan<T>(text: string, reader: PlanReader<T>, file?: string): T {
  const named = file === undefined ? {} : { file };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new PlanError("", `JSON (${error instanceof Error ? error.message : String(error)})`, { ...named, cause: error });
  }
  try {
    return reader(parsed, "");
  } catch (error) {
    throw error instanceof PlanError ? new PlanError(error.at, error.expected, { ...named, cause: error }) : error;
  }
}

/** The plan file at `path` in the target, parsed and read by `reader`; any bad value throws one message naming the file. */
export const readPlan = <T>(path: string, reader: PlanReader<T>): T => parsePlan(files.read(path), reader, path);

/** Any JSON value, unread: a member whose shape its own reader judges later, or a pass-through. */
export const planValue: PlanReader<unknown> = (value) => value;
