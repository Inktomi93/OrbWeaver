import type { ChatToolExecutionData, ToolDescriptor, ToolHandlerResult } from "@orb/contracts/tool-use";

/** A descriptor plus a handler that passes the turn's cancellation on to the work it starts. `Signal` is the
 *  runtime's abort type, which this isomorphic package cannot name; the server binds `AbortSignal`. */
export interface SignalledToolHandlerDefinition<A, Signal> extends ToolDescriptor<A> {
  readonly handler: (args: A, exec: ChatToolExecutionData & { readonly signal: Signal }) => Promise<ToolHandlerResult>;
}
