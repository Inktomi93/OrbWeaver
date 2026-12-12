// The browser-evidence disk door. Diagnostics deliberately retain their correlation and provenance
// fields while every page-controlled string/object crosses the same URL, credential, and size policy.

import type { CapturedConsole, CapturedRequest } from "../../floor/browser/browser-capture.ts";
import type { BrowserPageError } from "../../floor/browser/browser-contract.ts";
import type { BrowserDiagnostic } from "../../floor/browser/browser-diagnostics.ts";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import { readMember } from "../../floor/instrument/member.ts";
import type {
  DiskSafeBrowserDiagnostic,
  DiskSafeBrowserDiagnostics,
  DiskSafeBrowserPageError,
  DiskSafeCapturedConsole,
  DiskSafeCapturedRequest,
  DiskSafeLimitReceipt,
  DiskSafeTextEvidence,
} from "../contract/browser-evidence-redaction.ts";
import type { NetworkEvidenceLimits, NetworkLimitEvent, RedactedJsonValue } from "../contract/har-redaction.ts";
import { REDACTED } from "../contract/har-redaction.ts";
import { isSensitiveEvidenceName, redactNetworkUrl } from "./har-redaction.ts";
import { resolveNetworkEvidenceLimits } from "./har-redaction-limits.ts";
import { scrubPrivateText } from "./private-values.ts";

refuseDirectInvocation(import.meta.url, "pnpm snap <route>");

const OMITTED = "[OMITTED]";
const TRUNCATED = "[TRUNCATED]";
const URL_TOKEN = /(?:[a-z][a-z0-9+.-]{0,63}:\/\/|\/\/)[^\s"'<>]+|(?:\/|\.\.?\/)[^\s"'<>]{0,2048}\?[^\s"'<>]+/giu;
const ASSIGNMENT = /(^|[\s?&;,{[(])([A-Z][A-Z0-9_.-]{0,100})(\s*[:=]\s*)([^\s&;,}]+)/gimu;
const QUOTED_ASSIGNMENT = /(["'])([A-Z][A-Z0-9_.-]{0,100})\1(\s*:\s*)(["'])([^"']*)\4/giu;
const AUTH_SCHEME = /\b(Bearer|Basic)\s+[A-Z0-9._~+/-]+=*/giu;

interface RedactionContext {
  readonly limits: NetworkEvidenceLimits;
  readonly events: NetworkLimitEvent[];
}

interface ValueCursor extends RedactionContext {
  readonly path: string;
  readonly depth: number;
  readonly state: { fields: number };
  readonly active: WeakSet<object>;
}

function receipt(context: RedactionContext): DiskSafeLimitReceipt {
  return { policy: context.limits, events: context.events };
}

function bytePrefix(value: string, maxBytes: number): string {
  let bytes = 0;
  let output = "";
  for (const character of value) {
    const next = Buffer.byteLength(character, "utf8");
    if (bytes + next > maxBytes) {
      break;
    }
    output += character;
    bytes += next;
  }
  return output;
}

function bounded(value: string, path: string, context: RedactionContext): string {
  const bytes = Buffer.byteLength(value, "utf8");
  if (bytes <= context.limits.maxStringBytes) {
    return value;
  }
  const retainedTarget = Math.max(0, context.limits.maxStringBytes - Buffer.byteLength(TRUNCATED));
  const prefix = bytePrefix(value, retainedTarget);
  const retained = Buffer.byteLength(prefix);
  context.events.push({ kind: "string", path, original: bytes, retained, omitted: bytes - retained });
  return `${prefix}${TRUNCATED}`;
}

function redactUrls(value: string, path: string, context: RedactionContext): string {
  return value.replace(URL_TOKEN, (candidate) => {
    const safe = redactNetworkUrl(candidate, context.limits);
    context.events.push(...safe._orbMeasuredLimit.events.map((event) => ({ ...event, path: `${path}.url${event.path.slice(1)}` })));
    return safe.url;
  });
}

function safeUrl(value: string, path: string, context: RedactionContext): string {
  const safe = redactNetworkUrl(value, context.limits);
  context.events.push(...safe._orbMeasuredLimit.events.map((event) => ({ ...event, path: `${path}${event.path.slice(1)}` })));
  return safe.url;
}

function redactQuotedAssignment(...parts: unknown[]): string {
  const [match, quote, name, separator, valueQuote] = parts;
  if (typeof match !== "string" || typeof quote !== "string" || typeof name !== "string" || typeof separator !== "string" || typeof valueQuote !== "string") {
    return OMITTED;
  }
  return isSensitiveEvidenceName(name) ? `${quote}${name}${quote}${separator}${valueQuote}${REDACTED}${valueQuote}` : match;
}

function redactAssignments(value: string): string {
  const auth = value.replace(AUTH_SCHEME, REDACTED);
  const quoted = auth.replace(QUOTED_ASSIGNMENT, redactQuotedAssignment);
  return quoted.replace(ASSIGNMENT, (match, prefix: string, name: string, separator: string) =>
    isSensitiveEvidenceName(name) ? `${prefix}${name}${separator}${REDACTED}` : match,
  );
}

// A field the browser names from a closed vocabulary: a typed word that matches one must not rewrite a field readers branch on.
function safeLabel(value: string, path: string, context: RedactionContext): string {
  return bounded(redactAssignments(redactUrls(value, path, context)), path, context);
}

// Scrub before the bound, or the cut can leave half a value behind.
function safeText(value: string, path: string, context: RedactionContext): string {
  return safeLabel(scrubPrivateText(value), path, context);
}

function unreadableValue(cursor: ValueCursor, path: string): RedactedJsonValue {
  cursor.events.push({ kind: "unreadable", path, original: null, retained: 0, omitted: 1 });
  return OMITTED;
}

function child(cursor: ValueCursor, path: string): ValueCursor {
  return { ...cursor, path, depth: cursor.depth + 1 };
}

function objectEntries(value: object, cursor: ValueCursor): readonly [string, unknown][] {
  return Object.keys(value)
    .toSorted()
    .map((key) => {
      // a throwing getter is recorded by unreadableValue (unreadableValue in browser-evidence-redaction.ts, an `unreadable` limit event) and the field becomes [OMITTED]; writeManifest in ops/manifest.ts turns any incomplete receipt into `bounded` artifact completeness. The thrown value stays out of the artifact because it can hold a page secret. Ends if unreadableValue stops pushing the event.
      try {
        return [key, readMember(value, key)] as const;
      } catch {
        return [key, unreadableValue(cursor, `${cursor.path}.${safeText(key, `${cursor.path}.$key`, cursor)}`)] as const;
      }
    });
}

function retainedFields<T>(source: readonly T[], cursor: ValueCursor): readonly T[] {
  const remaining = Math.max(0, cursor.limits.maxFields - cursor.state.fields);
  const kept = source.slice(0, remaining);
  cursor.state.fields += kept.length;
  if (source.length > kept.length) {
    cursor.events.push({ kind: "fields", path: cursor.path, original: source.length, retained: kept.length, omitted: source.length - kept.length });
  }
  return kept;
}

function structured(value: unknown, cursor: ValueCursor): RedactedJsonValue {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return typeof value === "number" && !Number.isFinite(value) ? null : value;
  }
  if (typeof value === "string") {
    return safeText(value, cursor.path, cursor);
  }
  if (typeof value !== "object") {
    cursor.events.push({ kind: "unsupported", path: cursor.path, original: null, retained: 0, omitted: 1 });
    return OMITTED;
  }
  if (cursor.active.has(value)) {
    cursor.events.push({ kind: "cycle", path: cursor.path, original: null, retained: 0, omitted: 1 });
    return OMITTED;
  }
  if (cursor.depth >= cursor.limits.maxDepth) {
    cursor.events.push({ kind: "depth", path: cursor.path, original: cursor.depth, retained: cursor.limits.maxDepth, omitted: 1 });
    return OMITTED;
  }
  cursor.active.add(value);
  const result: RedactedJsonValue = Array.isArray(value)
    ? retainedFields(value, cursor).map((member, index) => structured(member, child(cursor, `${cursor.path}[${index}]`)))
    : Object.fromEntries(
        retainedFields(objectEntries(value, cursor), cursor).map(([key, member]) => {
          const safeKey = safeText(key, `${cursor.path}.$key`, cursor);
          return [safeKey, isSensitiveEvidenceName(key) ? REDACTED : structured(member, child(cursor, `${cursor.path}.${safeKey}`))];
        }),
      );
  cursor.active.delete(value);
  return result;
}

function safeValue(value: unknown, path: string, context: RedactionContext): RedactedJsonValue {
  return structured(value, { ...context, path, depth: 0, state: { fields: 0 }, active: new WeakSet() });
}

function fallback(limits: NetworkEvidenceLimits): DiskSafeBrowserDiagnostic {
  const events: NetworkLimitEvent[] = [{ kind: "unreadable", path: "$", original: null, retained: 0, omitted: null }];
  return {
    origin: "instrument-limit",
    source: "redaction",
    level: "error",
    category: "unreadable",
    text: OMITTED,
    timestamp: 0,
    location: null,
    stack: null,
    requestId: null,
    issueCode: null,
    details: null,
    backendNodeId: null,
    contextIndex: 0,
    pageIndex: 0,
    evidenceWindow: 0,
    raw: null,
    _orbMeasuredLimit: { policy: limits, events },
  };
}

export function redactEvidenceText(input: string, overrides: Partial<NetworkEvidenceLimits> = {}): DiskSafeTextEvidence {
  const context: RedactionContext = { limits: resolveNetworkEvidenceLimits(overrides), events: [] };
  return { text: scrubPrivateText(safeText(input, "$.text", context)), _orbMeasuredLimit: receipt(context) };
}

/** {@link redactEvidenceText} for a label the browser names, such as a method, which holds no page text to scrub. */
export function redactEvidenceLabel(input: string): string {
  return safeLabel(input, "$.text", { limits: resolveNetworkEvidenceLimits({}), events: [] });
}

export function redactBrowserPageError(input: BrowserPageError, overrides: Partial<NetworkEvidenceLimits> = {}): DiskSafeBrowserPageError {
  const context: RedactionContext = { limits: resolveNetworkEvidenceLimits(overrides), events: [] };
  return {
    kind: input.kind,
    name: input.name === null ? null : safeText(input.name, "$.name", context),
    message: safeText(input.message, "$.message", context),
    stack: input.stack === null ? null : safeText(input.stack, "$.stack", context),
    _orbMeasuredLimit: receipt(context),
  };
}

export function redactBrowserDiagnostic(input: BrowserDiagnostic, overrides: Partial<NetworkEvidenceLimits> = {}): DiskSafeBrowserDiagnostic {
  const limits = resolveNetworkEvidenceLimits(overrides);
  // a hostile diagnostic fails closed to fallback() (fallback in browser-evidence-redaction.ts, an `unreadable` event on a category `unreadable` record); writeSnapDiagnosticEvidence in run-bundle-diagnostics.ts counts those events into the run's diagnostic limit state. The thrown value is dropped on purpose because it can hold a page secret. Ends if fallback stops carrying the event.
  try {
    const context: RedactionContext = { limits, events: [] };
    return {
      origin: input.origin,
      source: safeLabel(input.source, "$.source", context),
      level: input.level,
      category: input.category === null ? null : safeLabel(input.category, "$.category", context),
      text: safeText(input.text, "$.text", context),
      timestamp: input.timestamp,
      location:
        input.location === null
          ? null
          : { url: safeUrl(input.location.url, "$.location.url", context), line: input.location.line, column: input.location.column },
      stack: safeValue(input.stack, "$.stack", context),
      requestId: input.requestId === null ? null : safeLabel(input.requestId, "$.requestId", context),
      issueCode: input.issueCode === null ? null : safeLabel(input.issueCode, "$.issueCode", context),
      details: safeValue(input.details, "$.details", context),
      backendNodeId: input.backendNodeId,
      contextIndex: input.contextIndex,
      pageIndex: input.pageIndex,
      evidenceWindow: input.evidenceWindow,
      raw: safeValue(input.raw, "$.raw", context),
      _orbMeasuredLimit: receipt(context),
    };
  } catch {
    return fallback(limits);
  }
}

export function redactBrowserDiagnostics(input: readonly BrowserDiagnostic[], overrides: Partial<NetworkEvidenceLimits> = {}): DiskSafeBrowserDiagnostics {
  const limits = resolveNetworkEvidenceLimits(overrides);
  // a hostile collection returns an empty batch whose receipt holds an `unreadable` event (redactBrowserDiagnostics in browser-evidence-redaction.ts); writeSnapDiagnosticEvidence in run-bundle-diagnostics.ts counts the batch receipt and manifest.ts files it as diagnosticRedaction. The thrown value is dropped on purpose because it can hold a page secret. Ends if that receipt event is removed.
  try {
    const retained = input.slice(0, limits.maxEntries).map((entry) => redactBrowserDiagnostic(entry, limits));
    const events: NetworkLimitEvent[] =
      input.length > retained.length
        ? [{ kind: "entries", path: "$", original: input.length, retained: retained.length, omitted: input.length - retained.length }]
        : [];
    return { records: retained, _orbMeasuredLimit: { policy: limits, events } };
  } catch {
    return {
      records: [],
      _orbMeasuredLimit: { policy: limits, events: [{ kind: "unreadable", path: "$", original: null, retained: 0, omitted: null }] },
    };
  }
}

export function redactCapturedConsole(input: CapturedConsole, overrides: Partial<NetworkEvidenceLimits> = {}): DiskSafeCapturedConsole {
  const limits = resolveNetworkEvidenceLimits(overrides);
  // a hostile console entry returns the OMITTED record whose receipt holds an `unreadable` event (redactCapturedConsole in browser-evidence-redaction.ts); writeManifest in ops/manifest.ts turns that receipt into `bounded` artifact completeness. The thrown value is dropped on purpose because it can hold a page secret. Ends if that receipt event is removed.
  try {
    const context: RedactionContext = { limits, events: [] };
    return {
      type: safeLabel(input.type, "$.type", context),
      text: safeText(input.text, "$.text", context),
      location: input.location === null ? null : { ...input.location, url: safeUrl(input.location.url, "$.location.url", context) },
      line: safeText(input.line, "$.line", context),
      _orbMeasuredLimit: receipt(context),
    };
  } catch {
    return {
      type: "error",
      text: OMITTED,
      location: null,
      line: OMITTED,
      _orbMeasuredLimit: { policy: limits, events: [{ kind: "unreadable", path: "$", original: null, retained: 0, omitted: null }] },
    };
  }
}

export function redactCapturedRequest(input: CapturedRequest, overrides: Partial<NetworkEvidenceLimits> = {}): DiskSafeCapturedRequest {
  const limits = resolveNetworkEvidenceLimits(overrides);
  // a hostile request summary returns the OMITTED record whose receipt holds an `unreadable` event (redactCapturedRequest in browser-evidence-redaction.ts); writeManifest in ops/manifest.ts turns that receipt into `bounded` artifact completeness. The thrown value is dropped on purpose because it can hold a page secret. Ends if that receipt event is removed.
  try {
    const context: RedactionContext = { limits, events: [] };
    return {
      method: safeLabel(input.method, "$.method", context),
      url: safeUrl(input.url, "$.url", context),
      status: input.status,
      failed: input.failed === null ? null : safeLabel(input.failed, "$.failed", context),
      type: safeLabel(input.type, "$.type", context),
      _orbMeasuredLimit: receipt(context),
    };
  } catch {
    return {
      method: OMITTED,
      url: OMITTED,
      status: null,
      failed: OMITTED,
      type: OMITTED,
      _orbMeasuredLimit: { policy: limits, events: [{ kind: "unreadable", path: "$", original: null, retained: 0, omitted: null }] },
    };
  }
}
