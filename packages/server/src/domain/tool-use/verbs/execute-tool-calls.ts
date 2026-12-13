// verb: executeToolCalls — the one execute pipeline both projections funnel through: per call, lookup →
// JSON.parse → the erased run-closure (safeParse → can() ceiling → invoke) → the one stringify site → record.
// Sequential by design (staged effects are order-dependent). Never throws for a per-call failure — every
// outcome is a ToolCallRecord the model reads and self-corrects on; result is always a JSON document.

import type { ToolCallInput } from "@orb/inference";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { ToolCallBatch, ToolExecutionContext } from "../contract/params.ts";
import type { ExecutedToolCall, RegisteredTool, ResolvedToolSet, RunOutcome } from "../contract/results.ts";
import type { ToolUseContext, ToolUseService } from "../contract/service.ts";
import { checkToolCapability } from "../substrate/capability.ts";

interface CallOutcome {
  readonly result: string;
  readonly isError: boolean;
}

function errorOutcome(message: string): CallOutcome {
  return { result: JSON.stringify({ error: message }), isError: true };
}

function serializeOutcome(name: string, outcome: RunOutcome): CallOutcome {
  switch (outcome.kind) {
    case "invalid":
      return errorOutcome(`invalid arguments for ${name}: ${outcome.issues}`);
    case "denied":
      return errorOutcome(`not permitted: ${name}`);
    case "threw":
      return errorOutcome(outcome.message);
    case "result":
      return outcome.ok ? { result: outcome.value, isError: false } : errorOutcome(outcome.value);
    default: {
      const exhausted: never = outcome;
      throw new DomainInternalFaultError(`unhandled RunOutcome ${JSON.stringify(exhausted)}`);
    }
  }
}

async function runCall<E extends ToolExecutionContext>(ctx: ToolUseContext, entry: RegisteredTool<E>, call: ToolCallInput, exec: E): Promise<CallOutcome> {
  let parsedJson: unknown;
  // owned by errorOutcome, whose isError true result lands in the tool-call record the model reads and can retry. Ends if a malformed-arguments call stops producing an isError record.
  try {
    parsedJson = JSON.parse(call.arguments);
  } catch {
    return errorOutcome(`malformed arguments (not JSON) for ${call.name}`);
  }
  const outcome = await entry.run(parsedJson, exec, () => checkToolCapability(entry.capability, exec, ctx.can));
  return serializeOutcome(call.name, outcome);
}

export function createExecuteToolCalls(ctx: ToolUseContext): ToolUseService["executeToolCalls"] {
  return async <E extends ToolExecutionContext>(set: ResolvedToolSet<E>, calls: ToolCallBatch, exec: E): Promise<readonly ExecutedToolCall[]> => {
    const byName = new Map(set.entries.map((entry) => [entry.name, entry]));
    const records: ExecutedToolCall[] = [];
    for (const call of calls) {
      const startedAt = ctx.clock();
      const entry = byName.get(call.name);
      let outcome: CallOutcome;
      if (entry === undefined) {
        outcome = errorOutcome(`unknown tool: ${call.name}`);
      } else {
        outcome = await runCall(ctx, entry, call, exec);
      }
      records.push({
        toolCallId: call.toolCallId,
        name: call.name,
        arguments: call.arguments,
        result: outcome.result,
        isError: outcome.isError,
        durationMs: ctx.clock() - startedAt,
        ...(entry?.displayName === undefined ? {} : { displayName: entry.displayName }),
        ...(entry?.replayHistory === undefined ? {} : { replayHistory: entry.replayHistory }),
      });
    }
    return records;
  };
}
