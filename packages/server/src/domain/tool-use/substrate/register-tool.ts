// domain/tool-use/substrate/register — THE ONE tool-registrar wrapper (D363). Each partition admits to its own set;
// the name and schema checks, the JSON-schema projection and the parse → ceiling → invoke closure are written here
// once, so the three sets cannot drift on the one thing they share — how a tool's result is normalised.
//
// WHY SUBSTRATE AND NOT A VERB: the three registrars are verbs, and a verb may not import another verb (the domain
// template's composition rule). This is the shared admission closure the three verbs call, not an admission door of
// its own, so it lives beside `partition.ts` — the other half of what the registry needs before a door exists.
//
// THE SET IS AN ARGUMENT, never a choice made here: a partition's own file names its key, its collision story, the
// columns its entries carry and the ceiling its calls run under. This file knows no partition.

import type { ToolHandlerResult } from "@orb/contracts/tool-use";
import { errorMessage } from "@orb/kit/error-message";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { z } from "zod";
import { ToolNameCollisionError } from "../contract/errors.ts";
import type { ToolExecutionContext } from "../contract/params.ts";
import { TOOL_NAME_RE } from "../contract/params.ts";
import type { ErasedTool, RunOutcome } from "../contract/results.ts";

/** How a partition's successful value reaches the model: a guest's own text verbatim, or a host value as JSON. */
export type ResultFormat = "text" | "json";

/** What a partition's ceiling answers once the arguments parse: the state its handler runs with, or the refusal it
 *  answers instead. A throw is an infrastructure fault and propagates, never an errors-as-data refusal. */
export type Ceiling<S> = { readonly admitted: S } | { readonly refused: RunOutcome };

/** The set a partition admits its tools to. A partition's file spells it; the wrapper never decides one. */
export interface AdmittedSet<E extends ToolExecutionContext> {
  /** The refusal a name this set already holds answers, or `null` when the name is free. */
  readonly taken: (name: string) => ToolNameCollisionError | null;
  /** How this set explains a name outside the OpenAI∩MCP charset. */
  readonly invalidName: string;
  readonly result: ResultFormat;
  /** Land the erased entry, adding the columns this set's entries carry. */
  readonly land: (tool: ErasedTool<E>) => void;
}

/** One registered tool as its partition declares it: the shared shape, the set's ceiling, and the handler call. */
export interface ToolDraft<A, E extends ToolExecutionContext, S> {
  readonly name: string;
  readonly description: string;
  /** Builds the args schema AFTER the name and collision checks, so a draft whose schema is untrusted work (a lifted
   *  guest JSON Schema) spends nothing on a name this set refuses. */
  readonly argsSchema: () => z.ZodType<A>;
  /** Asked after the arguments parse and before the handler runs: the `can()` gate, the installer authority, or a
   *  set that requires none of its own. */
  readonly ceiling: (exec: E, gate: () => void) => Ceiling<S> | Promise<Ceiling<S>>;
  readonly handler: (args: A, exec: E, admitted: S) => Promise<ToolHandlerResult>;
}

/** A handler's result in the registry's terminal shape. A `text` set returns its string verbatim — a guest's own
 *  JSON.stringify is then the model's JSON — while every host value rides as JSON. */
function outcomeOf(result: ToolHandlerResult, format: ResultFormat): RunOutcome {
  if (!result.ok) {
    return { kind: "result", ok: false, value: result.error };
  }
  return { kind: "result", ok: true, value: format === "text" ? String(result.value) : JSON.stringify(result.value) };
}

/** Register one tool into `admitted`: the name and schema checks, the cached JSON-schema projection and the fused
 *  parse → ceiling → invoke closure, from a draft the partition supplies. Boot-fatal on a bad or taken name, exactly
 *  as the three compose-time registrars were; a runtime set answers the same refusal to its own activation. */
export function registerTool<A, E extends ToolExecutionContext, S>(admitted: AdmittedSet<E>, draft: ToolDraft<A, E, S>): void {
  if (!TOOL_NAME_RE.test(draft.name)) {
    throw new ToolNameCollisionError(`${draft.name} (${admitted.invalidName})`);
  }
  const taken = admitted.taken(draft.name);
  if (taken !== null) {
    throw taken;
  }
  const argsSchema = draft.argsSchema();
  // Function-calling args are ALWAYS an object; the MCP projection needs the raw shape (the SDK's tool() takes a
  // shape, not JSON Schema). A non-object schema is a wiring bug — boot-fatal, like a bad name. The check reads a
  // second binding on purpose: narrowing `argsSchema` itself would erase `A` inside the run closure.
  const projection = argsSchema;
  if (!(projection instanceof z.ZodObject)) {
    throw new ToolNameCollisionError(`${draft.name} (invalid — argsSchema must be a z.object for the MCP projection)`);
  }
  admitted.land({
    name: draft.name,
    description: draft.description,
    parameters: projectJsonSchema(projection),
    argShape: projection.shape,
    run: async (parsedJson, exec, gate) => {
      const parsed = argsSchema.safeParse(parsedJson);
      if (!parsed.success) {
        // The zod issue summary IS the correction surface — the model reads it against its own schema.
        const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
        return { kind: "invalid", issues };
      }
      const verdict = await draft.ceiling(exec, gate);
      if ("refused" in verdict) {
        return verdict.refused;
      }
      // The `threw` arm is owned by `serializeOutcome` (execute-tool-calls.ts), which turns it into an error outcome
      // the model sees. It ends if the threw arm stops reaching that function.
      try {
        return outcomeOf(await draft.handler(parsed.data, exec, verdict.admitted), admitted.result);
      } catch (err) {
        return { kind: "threw", message: errorMessage(err) };
      }
    },
  });
}
