/** The KEY-MINIMAL projection: a new object holding exactly `keys`, read off `source`. The key tuple is
 *  the SINGLE spelling — the returned type is `Pick<T, K>` derived from the same tuple — so a projection
 *  and its declared key set cannot drift. Its reason for existing is SET-SEAMS §2.3 (S1/S2): a settings
 *  section's form value and its `owns` claim are both built from one `as const` tuple, which makes
 *  "the patch names only the keys this section owns" true by construction rather than by review. */
export function pickKeys<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
  // The accumulator is only Pick-shaped once every key has been copied; the loop below is that proof, so
  // the assertion is the sole cast (the `stripUndefined` posture below).
  const result = {} as Pick<T, K>;
  for (const key of keys) {
    result[key] = source[key];
  }
  return result;
}

/** Drop keys whose value is `undefined`; preserves nulls + falsy non-undefined values. Used by
 *  domain services that accept partial-edit inputs (Zod `.optional()`) and forward only the fields the
 *  caller actually set into a DB UPDATE — otherwise undefined would null-out a column we never meant to
 *  touch. */
export function stripUndefined<T extends object>(obj: T): Partial<T> {
  const result: Partial<T> = {};
  // `Object.keys` is typed `string[]`; the keys of `obj` are exactly `keyof T`, so narrow once here
  // (the sole cast) rather than re-casting each indexed access below.
  for (const key of Object.keys(obj) as (keyof T)[]) {
    const value = obj[key];
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

/** The one key a plain object cannot hold through assignment: `record[PROTO_KEY] = value` runs the inherited
 *  setter and re-parents `record`, and a zod record drops the key on parse. A boundary that accepts an
 *  untrusted key refuses this one. */
export const PROTO_KEY = "__proto__";

/** The value `record` OWNS at `key`, else `undefined`. A plain index on an untrusted key reads an inherited
 *  member (`constructor`, `toString`) as if the record held it, and `__proto__` reads the prototype itself. */
export function readOwnKey<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** A copy of `record` without `key`, keeping the key order. */
export function omitKey<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

/** Set `value` as `record`'s own enumerable property at `key`. The writer for a record that must hold every
 *  key, {@link PROTO_KEY} included: `record[key] = value` on `__proto__` runs the inherited setter, creates no
 *  own property and drops the value from `Object.entries` and JSON.
 *  @remarks `NoInfer` keeps the record the inference source; a `string` value would otherwise narrow `T` and
 *  refuse a `Record<string, unknown>` record. */
export function writeOwnKey<T>(record: Record<string, T>, key: string, value: NoInfer<T>): void {
  Object.defineProperty(record, key, { value, writable: true, enumerable: true, configurable: true });
}

// The steps a key chain may take, one per entry, so a recursive shape cannot make the type unbounded.
type ChainBudget = readonly [unknown, unknown, unknown, unknown, unknown, unknown];

/** Every key chain into `Root`: an object key or a list index, then a chain into what it holds. A pointer into a typed
 *  shape is one of these tuples, never a dotted string, so a renamed or deleted key fails `tsc` where it is named. */
export type KeyChain<Root, Budget extends readonly unknown[] = ChainBudget> = Budget extends readonly [unknown, ...infer Left]
  ? NonNullable<Root> extends readonly (infer Element)[]
    ? readonly [number] | readonly [number, ...KeyChain<Element, Left>]
    : NonNullable<Root> extends object
      ? // A one-step chain is one tuple over every key, so a key read off a list of the record's keys names a chain.
          | readonly [keyof NonNullable<Root> & string]
          | {
              readonly [Key in keyof NonNullable<Root> & string]-?: readonly [Key, ...KeyChain<NonNullable<NonNullable<Root>[Key]>, Left>];
            }[keyof NonNullable<Root> & string]
      : never
  : never;

/** The value a key chain names in `Root`, absence removed: what a read of a present leaf holds, a stated `null` included. */
export type ValueAt<Root, Chain> = Chain extends readonly []
  ? Exclude<Root, undefined>
  : Chain extends readonly [infer Key, ...infer Rest]
    ? NonNullable<Root> extends readonly (infer Element)[]
      ? Key extends number
        ? ValueAt<Element, Rest>
        : never
      : Key extends keyof NonNullable<Root>
        ? ValueAt<NonNullable<Root>[Key], Rest>
        : never
    : never;

/** One step of a key chain at runtime: an own key of a record, or an index into a list. */
type ChainKey = string | number;

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What `node` holds at one step: a list member for an index, a record's own member for a key, else `undefined`. */
function stepInto(node: unknown, key: ChainKey): unknown {
  if (typeof key === "number") {
    return Array.isArray(node) ? node[key] : undefined;
  }
  return isPlainRecord(node) ? readOwnKey(node, key) : undefined;
}

/** The value at `chain` in `root`, or `undefined` where the root holds nothing there. Only own members are read. */
export function valueAt<Root, const Chain extends KeyChain<Root>>(root: Root | null | undefined, chain: Chain): ValueAt<Root, Chain> | undefined;
export function valueAt(root: unknown, chain: readonly ChainKey[]): unknown {
  let node: unknown = root;
  for (const key of chain) {
    node = stepInto(node, key);
  }
  return node;
}

function setIn(node: unknown, chain: readonly ChainKey[], value: unknown): unknown {
  const [head, ...rest] = chain;
  if (head === undefined) {
    return value;
  }
  const child = setIn(stepInto(node, head), rest, value);
  if (typeof head === "number") {
    const list: unknown[] = Array.isArray(node) ? [...node] : [];
    list[head] = child;
    return list;
  }
  const record: Record<string, unknown> = isPlainRecord(node) ? { ...node } : {};
  writeOwnKey(record, head, child);
  return record;
}

/** A copy of `root` with `value` at `chain`, minting every record and list the chain passes through. */
export function withValueAt(root: Readonly<Record<string, unknown>>, chain: readonly ChainKey[], value: unknown): Record<string, unknown> {
  const written = setIn(root, chain, value);
  return isPlainRecord(written) ? { ...written } : { ...root };
}

/** What `node` holds once `chain` is dropped, or `undefined` when nothing is left of it. */
function pruned(node: unknown, chain: readonly ChainKey[]): unknown {
  const [head, ...rest] = chain;
  if (head === undefined) {
    return undefined;
  }
  if (Array.isArray(node)) {
    if (typeof head !== "number" || head >= node.length) {
      return node;
    }
    const kept = node.flatMap((member: unknown, at) => {
      const left = at === head ? pruned(member, rest) : member;
      return left === undefined ? [] : [left];
    });
    return kept.length === 0 ? undefined : kept;
  }
  if (typeof head === "number" || !isPlainRecord(node) || !Object.hasOwn(node, head)) {
    return node;
  }
  const left = pruned(node[head], rest);
  if (left === undefined) {
    const remaining = omitKey(node, head);
    return Object.keys(remaining).length === 0 ? undefined : remaining;
  }
  const record: Record<string, unknown> = { ...node };
  writeOwnKey(record, head, left);
  return record;
}

/** A copy of `root` without `chain`, pruning every record and list the drop empties, so a dropped leaf leaves no empty
 *  ancestor that would still read as stated. A chain that names nothing leaves the root as it was. */
export function withoutValueAt(root: Readonly<Record<string, unknown>>, chain: readonly ChainKey[]): Record<string, unknown> {
  const left = pruned(root, chain);
  return isPlainRecord(left) ? { ...left } : {};
}
