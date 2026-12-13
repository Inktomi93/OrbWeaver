// Only composed callers reach this lookup; capture and served routes invoke the same actual procedure.
import type { TrpcProcedurePath, TrpcWireOutput } from "./route-trpc.ts";

type WireProcedure<Path extends TrpcProcedurePath> = (input: unknown) => Promise<TrpcWireOutput<Path>>;

/** The procedure at `path` on a composed caller, answering in the JSON form tRPC sends: brands erased, an absent output as `null`. */
export function procedureAt<Path extends TrpcProcedurePath>(caller: object, path: Path): WireProcedure<Path> {
  const [namespace, name] = path.split(".");
  const group: unknown = namespace === undefined ? undefined : Reflect.get(caller, namespace);
  // A tRPC caller's namespaces are proxy functions.
  const reachable = (typeof group === "object" && group !== null) || typeof group === "function";
  const procedure: unknown = reachable && name !== undefined ? Reflect.get(group, name) : undefined;
  if (typeof procedure !== "function") {
    throw new Error(`The corpus root has no procedure ${path}`);
  }
  return async (input) => {
    const answer: unknown = await Reflect.apply(procedure, group, [input]);
    return JSON.parse(JSON.stringify(answer ?? null)) as TrpcWireOutput<Path>;
  };
}
