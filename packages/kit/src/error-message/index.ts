// The ONE home for "turn an unknown caught value into a human-readable message", and for walking its `cause` chain. This exact ternary
// was re-rolled ~50× across client + server before the lift (C3-1) — every catch block that wants
// `err.message` when the throw was an Error and a best-effort stringification otherwise should import
// this instead of re-typing the idiom.
//
// Deliberately tiny and dependency-free: kit is importable from every layer (client, server, scripts)
// and this must never grow logging / classification concerns — those live elsewhere.

// `Error.isError` over `instanceof Error` (Node-26 program §4.8): this is the repo's ONE unknown->message
// narrowing boundary, and it is exactly where a CROSS-REALM error arrives (a vm/worker/iframe Error fails
// `instanceof` against the host realm's prototype and would silently stringify to "[object Error]"). The
// brand check is realm-agnostic. NOTE the deliberate non-swap: the plugin-host membrane's guest->host path
// (`infra/plugin-host/sandbox.ts` readError) duck-types a `ctx.dump()`ed QuickJS value, which is not an
// Error of ANY realm — `Error.isError` is WRONG there and stays unswapped.
export function errorMessage(err: unknown): string {
  return Error.isError(err) ? err.message : String(err);
}

/** The value itself when it is an Error, else an Error that carries it as `cause`. A rethrow or promise
 *  rejection of a caught `unknown` or an abort `reason` goes through this so a consumer always sees an Error. */
export function toError(value: unknown): Error {
  return Error.isError(value) ? value : new Error(String(value), { cause: value });
}

// One link's `cause`, or none.
function causeOf(value: unknown): unknown {
  return typeof value === "object" && value !== null && "cause" in value ? value.cause : undefined;
}

/** `value` and every `cause` beneath it, outermost first, ending at the first link with no `cause`. The `seen` set is the
 *  whole termination argument: a chain is finite unless it cycles, and a cycle ends the walk at the link it revisits, so
 *  no depth bound cuts a real chain short. */
export function* causeChain(value: unknown): Generator<unknown, void, undefined> {
  const seen = new Set<unknown>();
  for (let link = value; link !== undefined && !seen.has(link); link = causeOf(link)) {
    seen.add(link);
    yield link;
  }
}
