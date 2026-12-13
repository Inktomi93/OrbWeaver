// Bounded out-of-order CDP ExtraInfo correlation. Active request ids may overflow; orphans may not.
import type { InstrumentCurrentScope } from "../artifacts/artifact-scope.ts";
import { aggregateScope } from "../artifacts/artifact-scope.ts";
import type { BrowserEvidenceRetentionReceipt } from "./browser-evidence-ring.ts";
import { BROWSER_EVIDENCE_SOURCES } from "./browser-evidence-ring.ts";

export const NETWORK_EXTRA_KINDS = ["requestExtra", "responseExtra"] as const;
export type NetworkExtraKind = (typeof NETWORK_EXTRA_KINDS)[number];

interface PendingExtra<Event> {
  readonly event: Event;
  readonly scope: InstrumentCurrentScope;
}

interface ExtraScopeStats {
  readonly scope: InstrumentCurrentScope;
  observed: number;
  dropped: number;
  start: number;
  end: number;
}

/** One ExtraInfo event, tagged by the kind that decides which queue holds it. */
export type NetworkExtraEvent<Request, Response> =
  | { readonly kind: "requestExtra"; readonly event: Request }
  | { readonly kind: "responseExtra"; readonly event: Response };

type PendingNetworkExtraInput<Request, Response> = NetworkExtraEvent<Request, Response> & {
  readonly requestId: string;
  readonly scope: InstrumentCurrentScope;
  readonly isActive: (requestId: string) => boolean;
};

interface PendingOrderEntry {
  readonly kind: NetworkExtraKind;
  readonly requestId: string;
}

export class PendingNetworkExtras<Request = unknown, Response = unknown> {
  readonly #request = new Map<string, PendingExtra<Request>[]>();
  readonly #response = new Map<string, PendingExtra<Response>[]>();
  readonly #evictable = new Map<string, PendingOrderEntry>();
  readonly #scopes = new Map<string, ExtraScopeStats>();
  readonly #capacity: number;
  #observed = 0;
  #dropped = 0;
  #retainedEntries = 0;

  constructor(capacity: number) {
    if (!(Number.isInteger(capacity) && capacity > 0)) {
      throw new Error(`pending ExtraInfo capacity must be a positive integer, got ${String(capacity)}`);
    }
    this.#capacity = capacity;
  }

  #map(kind: NetworkExtraKind): Map<string, readonly PendingExtra<unknown>[]> {
    return kind === "requestExtra" ? this.#request : this.#response;
  }

  #orderKey(kind: NetworkExtraKind, requestId: string): string {
    return `${kind}\0${requestId}`;
  }

  #observe(scope: InstrumentCurrentScope): void {
    const key = JSON.stringify(scope);
    const cursor = this.#observed;
    this.#observed += 1;
    const stats = this.#scopes.get(key) ?? { scope, observed: 0, dropped: 0, start: cursor, end: cursor + 1 };
    stats.observed += 1;
    stats.end = cursor + 1;
    this.#scopes.set(key, stats);
  }

  #drop(scope: InstrumentCurrentScope): void {
    const stats = this.#scopes.get(JSON.stringify(scope));
    if (stats !== undefined) {
      stats.dropped += 1;
    }
    this.#dropped += 1;
  }

  #trim(isActive: (requestId: string) => boolean): void {
    while (this.#retainedEntries > this.#capacity) {
      const candidate = this.#evictable.values().next().value;
      if (candidate === undefined) {
        return;
      }
      this.#evictable.delete(this.#orderKey(candidate.kind, candidate.requestId));
      if (isActive(candidate.requestId)) {
        continue;
      }
      const pending = this.#map(candidate.kind);
      const removed = pending.get(candidate.requestId) ?? [];
      pending.delete(candidate.requestId);
      this.#retainedEntries -= removed.length;
      for (const item of removed) {
        this.#drop(item.scope);
      }
    }
  }

  assign(input: PendingNetworkExtraInput<Request, Response>): void {
    const { kind, requestId, scope, isActive } = input;
    const queued =
      input.kind === "requestExtra"
        ? this.#enqueue(this.#request, requestId, { event: input.event, scope })
        : this.#enqueue(this.#response, requestId, { event: input.event, scope });
    if (queued === 1 && !isActive(requestId)) {
      this.#evictable.set(this.#orderKey(kind, requestId), { kind, requestId });
    }
    this.#retainedEntries += 1;
    this.#observe(scope);
    this.#trim(isActive);
  }

  // The queue's length after the push, so the caller can tell a first entry from a later one.
  #enqueue<Event>(pending: Map<string, PendingExtra<Event>[]>, requestId: string, entry: PendingExtra<Event>): number {
    const queue = pending.get(requestId) ?? [];
    queue.push(entry);
    pending.set(requestId, queue);
    return queue.length;
  }

  takeRequest(requestId: string): Request | null {
    return this.#take(this.#request, "requestExtra", requestId);
  }

  takeResponse(requestId: string): Response | null {
    return this.#take(this.#response, "responseExtra", requestId);
  }

  #take<Event>(pending: Map<string, PendingExtra<Event>[]>, kind: NetworkExtraKind, requestId: string): Event | null {
    const queue = pending.get(requestId);
    const value = queue?.shift() ?? null;
    if (value !== null) {
      this.#retainedEntries -= 1;
    }
    if (queue?.length === 0) {
      pending.delete(requestId);
      this.#evictable.delete(this.#orderKey(kind, requestId));
    }
    return value === null ? null : value.event;
  }

  discard(requestId: string): void {
    for (const kind of NETWORK_EXTRA_KINDS) {
      const pending = this.#map(kind);
      const removed = pending.get(requestId) ?? [];
      pending.delete(requestId);
      this.#retainedEntries -= removed.length;
      this.#evictable.delete(this.#orderKey(kind, requestId));
      for (const item of removed) {
        this.#drop(item.scope);
      }
    }
  }

  clear(): void {
    for (const requestId of new Set([...this.#request.keys(), ...this.#response.keys()])) {
      this.discard(requestId);
    }
  }

  state(): { readonly requestIds: number; readonly responseIds: number } {
    return { requestIds: this.#request.size, responseIds: this.#response.size };
  }

  receipts(): readonly BrowserEvidenceRetentionReceipt[] {
    const aggregate: BrowserEvidenceRetentionReceipt = {
      source: BROWSER_EVIDENCE_SOURCES.networkExtras,
      capacity: this.#capacity,
      observed: this.#observed,
      retained: this.#observed - this.#dropped,
      dropped: this.#dropped,
      complete: this.#dropped === 0,
      cursor: { start: 0, end: this.#observed, retainedStart: this.#dropped },
      scope: aggregateScope(),
    };
    return [
      aggregate,
      ...[...this.#scopes.values()].map(
        (stats): BrowserEvidenceRetentionReceipt => ({
          source: BROWSER_EVIDENCE_SOURCES.networkExtras,
          capacity: this.#capacity,
          observed: stats.observed,
          retained: stats.observed - stats.dropped,
          dropped: stats.dropped,
          complete: stats.dropped === 0,
          cursor: { start: stats.start, end: stats.end, retainedStart: stats.dropped === 0 ? stats.start : stats.end - (stats.observed - stats.dropped) },
          scope: stats.scope,
        }),
      ),
    ];
  }
}
