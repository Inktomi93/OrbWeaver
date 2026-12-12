// Owns native Query cleanup and the actual child close; never replaces the omitted SDK spawn.

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { errorMessage } from "@orb/kit/error-message";
import { NO_PROVIDER_SECRETS, redactSecretsFromText, resolvedScrubSet, scrubbedError, scrubbedText } from "#backends/http";
import type { ScrubbedError, ScrubbedText } from "#contract";
import { ownText, ProviderError } from "#contract";
import type { ProviderErrorClass } from "#src/contract/errors.ts";
import type { AgentSdkExecution, AgentSdkExecutionDeps, AgentSdkQueryLease } from "./contract.ts";
import { SdkStderr } from "./stderr.ts";
import { isQueryAbort } from "./wire-read.ts";

/** Publish ownership before native query construction, including deferred spawns and construction failures. */
export function createAgentSdkExecution(deps: AgentSdkExecutionDeps): AgentSdkExecution {
  const active = new Set<OwnedQuery>();
  const failures: Error[] = [];
  let cancelled = false;
  const recordFailure = (error: Error): void => {
    failures.push(error);
    deps.log.error({ error: scrubbedText(error.message, NO_PROVIDER_SECRETS) }, "agent-sdk: query cleanup failed");
  };
  const cancel = (): void => {
    cancelled = true;
    for (const owner of active) {
      owner.cancel();
    }
  };
  return {
    open: (connection, input, signal): AgentSdkQueryLease => {
      if (cancelled) {
        throw new ProviderError({ kind: "aborted", retryable: false, message: ownText`agent-sdk: execution scope is closed` });
      }
      const owner = new OwnedQuery([connection, input, signal], deps, recordFailure, () => active.delete(owner));
      active.add(owner);
      return owner.open();
    },
    cancel,
    settle: async (): Promise<void> => {
      cancel();
      await Promise.all([...active].map((owner) => owner.close()));
      if (failures.length > 0) {
        throw new AggregateError(failures, "agent-sdk: owned query cleanup failed");
      }
    },
  };
}

class OwnedQuery {
  private readonly controller = new AbortController();
  private readonly children = new Set<Promise<void>>();
  private readonly constructed = Promise.withResolvers<void>();
  private readonly exitFailures = new WeakSet<Error>();
  private physicalChild: ChildProcessWithoutNullStreams | undefined;
  private readonly secrets;
  private readonly stderr;
  private readonly privateStderr;
  private readonly stdoutRecords;
  private query: ReturnType<AgentSdkExecutionDeps["query"]> | undefined;
  private closing: Promise<void> | undefined;
  private readonly abort = (): void => this.cancel();

  private readonly input: Parameters<AgentSdkExecutionDeps["query"]>[0];
  private readonly signal: AbortSignal;
  private readonly deps: AgentSdkExecutionDeps;
  private readonly recordFailure: (error: Error) => void;
  private readonly release: () => void;

  constructor(
    [connection, input, signal]: Parameters<AgentSdkExecution["open"]>,
    deps: AgentSdkExecutionDeps,
    recordFailure: (error: Error) => void,
    release: () => void,
  ) {
    this.input = input;
    this.signal = signal;
    this.deps = deps;
    this.recordFailure = recordFailure;
    this.release = release;
    // `transport: null` is a fact about this wire: the spawn authenticates only through the credential env
    // (`buildClaudeSdkEnv`), so no user-authored header or key-in-body field exists to scrub.
    this.secrets = resolvedScrubSet({ credential: connection.credential, transport: null });
    this.stderr = new SdkStderr(this.secrets, input.options?.stderr);
    this.privateStderr = new SdkStderr(this.secrets);
    // Native readline removes CR/LF before these diagnostic records reach the owner.
    this.stdoutRecords = new SdkStderr(this.secrets.flatMap((secret) => [secret, ...secret.split(/\r\n|\r|\n/u).filter((part) => part.length > 0)]));
    signal.addEventListener("abort", this.abort, { once: true });
    if (signal.aborted) {
      this.controller.abort();
    }
  }

  open(): AgentSdkQueryLease {
    try {
      const spawn = this.deps.spawn;
      const options = {
        ...this.input.options,
        ...this.deps.native,
        abortController: this.controller,
        diagnosticProjection: {
          record: (text: string): string => redactSecretsFromText(text, this.secrets),
          stderr: (text: string, end: boolean): string => this.privateStderr.append(text) + (end ? this.privateStderr.end() : ""),
          stdoutRecord: (text: string): string => this.stdoutRecords.append(text) + this.stdoutRecords.end(),
        },
        onProcessExitError: (error: Error): void => {
          this.exitFailures.add(error);
        },
        ...(this.input.options?.stderr === undefined
          ? {
              onDecodedStderr: (text: string): void => {
                this.stderr.append(text);
              },
            }
          : {
              stderr: (text: string): void => {
                this.stderr.append(text);
              },
            }),
        ...(spawn === undefined
          ? {
              onNativeProcessCreated: (child: Parameters<NonNullable<NonNullable<AgentSdkExecutionDeps["native"]>["onNativeProcessCreated"]>>[0]): void => {
                this.physicalChild = child;
                this.children.add(new Promise<void>((resolve) => child.once("close", () => resolve())));
                this.deps.native?.onNativeProcessCreated?.(child);
              },
              onNativeProcessCleanupError: (error: unknown): void => {
                this.recordFailure(this.safeCause(error));
              },
            }
          : { spawnClaudeCodeProcess: this.spawn(spawn) }),
      };
      this.query = this.deps.query({ ...this.input, options });
      return {
        query: this.query,
        signal: this.controller.signal,
        stderrTail: (): string => this.stderr.tail(),
        safeErrorMessage: (error: unknown): ScrubbedText => this.safeErrorMessage(error),
        safeCause: (error: unknown): ScrubbedError => this.safeCause(error),
        failureClassOf: (error: unknown): ProviderErrorClass => this.failureClassOf(error),
        [Symbol.asyncDispose]: (): Promise<void> => this.close(),
      };
    } catch (error) {
      this.controller.abort();
      this.closing ??= this.finish();
      throw this.constructionFailure(error);
    } finally {
      this.constructed.resolve();
    }
  }

  private spawn(execute: NonNullable<AgentSdkExecutionDeps["spawn"]>): NonNullable<AgentSdkExecutionDeps["spawn"]> {
    return (options): ReturnType<NonNullable<AgentSdkExecutionDeps["spawn"]>> => {
      if (this.controller.signal.aborted) {
        throw new ProviderError({ kind: "aborted", retryable: false, message: ownText`agent-sdk: spawn was cancelled` });
      }
      const child = execute(options);
      this.physicalChild = child;
      const decoder = new StringDecoder("utf8");
      child.stderr.on("data", (chunk: Buffer) => this.stderr.append(decoder.write(chunk)));
      child.stderr.on("error", (error: Error) => {
        this.recordFailure(scrubbedError(error, this.secrets));
      });
      child.stderr.once("close", () => {
        this.stderr.append(decoder.end());
        this.stderr.end();
      });
      this.children.add(new Promise<void>((resolve) => child.once("close", () => resolve())));
      return child;
    };
  }

  cancel(): void {
    this.controller.abort();
    this.closing ??= this.finish();
  }

  // The SDK exports no error class but its abort, so the one failure besides a cancel that a re-run can cure is the one
  // this query saw its child exit with. Anything else is the `unknown` floor the HTTP classifier keeps
  // (`../http/error-classify.ts`): a fault in this process re-run is a second bill for the same fault.
  private failureClassOf(error: unknown): ProviderErrorClass {
    if (isQueryAbort(error)) {
      return { kind: "aborted", retryable: false };
    }
    return error instanceof Error && this.exitFailures.has(error) ? { kind: "server", retryable: true } : { kind: "unknown", retryable: false };
  }

  // The SDK spawns while the query is built, so a spawn fault (a missing executable) throws here, before any lease
  // exists to classify it; it leaves as the same classified, scrubbed error a lease would have made of it.
  private constructionFailure(error: unknown): ProviderError {
    if (error instanceof ProviderError) {
      return error;
    }
    return new ProviderError({ ...this.failureClassOf(error), message: this.safeErrorMessage(error), cause: this.safeCause(error) });
  }

  private safeCause(error: unknown): ScrubbedError {
    return scrubbedError(error, this.secrets, this.safeErrorMessage(error));
  }

  private safeErrorMessage(error: unknown): ScrubbedText {
    const child = this.physicalChild;
    if (error instanceof Error && this.exitFailures.has(error) && child !== undefined) {
      const status = child.signalCode === null ? `code ${child.exitCode}` : `signal ${child.signalCode}`;
      const tail = this.stderr.tail();
      return scrubbedText(`agent-sdk process exited with ${status}${tail.length === 0 ? "" : `: ${tail}`}`, this.secrets);
    }
    return scrubbedText(errorMessage(error), this.secrets);
  }

  close(): Promise<void> {
    this.closing ??= this.finish();
    return this.closing;
  }

  private async finish(): Promise<void> {
    await this.constructed.promise;
    try {
      this.query?.close();
      await this.query?.return(undefined);
    } catch (error) {
      this.recordFailure(this.safeCause(error));
    } finally {
      await Promise.all(this.children);
      this.stderr.end();
      this.privateStderr.end();
      this.stdoutRecords.end();
      this.signal.removeEventListener("abort", this.abort);
      this.release();
    }
  }
}
