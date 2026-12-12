import type { PluginHostRefusalCode, PluginLlmFailureKind, PluginLogLevel } from "@orb/contracts/plugin";
import {
  PLUGIN_CHANNEL_FULL_CODE,
  PLUGIN_HOST_REFUSAL_CODES,
  PLUGIN_LLM_FAILURE_KINDS,
  PLUGIN_LOG_LEVELS,
  PLUGIN_UI_HOST_CALL_FAILED,
  PluginHostDeadlineError,
} from "@orb/contracts/plugin";
import type {
  BrokerParentMessage,
  CommandResponse,
  ParentBrokerMessage,
  PluginBridgeOperation,
  PluginCommandOperation,
  PluginSyncOperation,
  RpcError,
  RpcResult,
  WorkerBrokerMessage,
} from "./contract/process-protocol.ts";
import { PLUGIN_BRIDGE_OPERATIONS, PLUGIN_COMMAND_OPERATIONS, PLUGIN_SYNC_OPERATIONS } from "./contract/process-protocol.ts";

export const PLUGIN_BROKER_SYNC_TIMEOUT_MS = 10_000;
/** The error name of a refusal the host made for a reason the plugin did not cause: a broker that stopped answering,
 *  a runtime replaced before the command ran, shutdown. The parent turns it into a refusal that is never a strike. */
export const PLUGIN_HOST_UNAVAILABLE = "PluginHostUnavailable";
/** What a call or reply refused by a full channel carries, under {@link PLUGIN_HOST_UNAVAILABLE} and with
 *  {@link PLUGIN_CHANNEL_FULL_CODE}: the host's own capacity, which the plugin may retry and which is never a strike. */
export const PLUGIN_CHANNEL_FULL = "plugin host: a channel between the plugin host's processes is full; this call was refused, retry it";
/** What a command for a runtime the host already ended or retired is refused with, under {@link PLUGIN_HOST_UNAVAILABLE}:
 *  the host's own lifecycle, not the plugin's doing. */
export const PLUGIN_STALE_RUNTIME = "plugin host: stale or unknown runtime id";
/** The error name of an invocation the host ended: at its settlement wall, at its CPU window, or by terminating its
 *  stuck Worker. */
export const PLUGIN_INVOCATION_ENDED = "PluginInvocationEnded";
/** The error name of a command the broker failed because it lost the command's runtime: its Worker exited, broke the
 *  protocol, or was terminated by its lifecycle. */
export const PLUGIN_RUNTIME_LOST = "PluginRuntimeLost";
/** A command whose runtime the broker lost, under {@link PLUGIN_RUNTIME_LOST}: minted by the broker, decoded by
 *  {@link fromRpcError}. A guest's error never crosses under this name, since the port rethrows it by message. */
export class PluginRuntimeLostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = PLUGIN_RUNTIME_LOST;
  }
}
/** An invocation the host ended, under {@link PLUGIN_INVOCATION_ENDED}: the class the parent matches, decoded from the
 *  wire by {@link fromRpcError}. */
export class PluginInvocationEndedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = PLUGIN_INVOCATION_ENDED;
  }
}
/** The error message of an invocation its caller stopped waiting for, which the host ended as cancelled: no strike. */
export const PLUGIN_INVOCATION_CANCELLED = "plugin host: invocation cancelled by its caller";
/** The error message of an invocation its caller stopped waiting for while it waited on no host call: the host ended it,
 *  under {@link PLUGIN_INVOCATION_ENDED}, and it strikes (D347). */
export const PLUGIN_INVOCATION_ENDED_PARKED = "plugin host: invocation ended — it was parked on no host call when its caller stopped waiting";
/** The Int32 slots a Worker shares with its broker to report its guest work: the open span's sequence number (0 while
 *  no span is open), that span's CPU window in ms, and the running total of closed spans in ms, which wraps. */
export const SPAN_SEQUENCE_SLOT = 0;
export const SPAN_WINDOW_SLOT = 1;
export const SPAN_CLOSED_TOTAL_SLOT = 2;
export const SPAN_SLOTS_BYTES = (SPAN_CLOSED_TOTAL_SLOT + 1) * Int32Array.BYTES_PER_ELEMENT;
export const PLUGIN_BROKER_SYNC_RESULT_BYTES = 2_097_152;
/** The longest line the watchdog reads as a heartbeat; a longer line on the broker's stderr is passed on as text. */
export const PLUGIN_BROKER_BEAT_MAX_BYTES = 8192;
/** Random bytes in the key a broker gives its watchdog with its readiness, before it starts any Worker; each beat carries
 *  it, base64url-encoded in {@link PLUGIN_BROKER_BEAT_KEY_CHARS} characters. */
export const PLUGIN_BROKER_BEAT_KEY_BYTES = 32;
export const PLUGIN_BROKER_BEAT_KEY_CHARS = Buffer.alloc(PLUGIN_BROKER_BEAT_KEY_BYTES).toString("base64url").length;
/** Largest inherited-channel JSON frame. `net.fetchAsset` may carry a 5 MiB image as base64. */
export const PLUGIN_BROKER_MESSAGE_MAX_BYTES = 10_485_760;
const PROCESS_ID_MIN_CHARS = 16;

// A command's answer, from the Worker to the broker or from the broker to the parent. Only a host-unavailable refusal
// may ride as its recorded refusal.
function parseCommandResponse(value: Readonly<Record<string, unknown>>): CommandResponse | null {
  if (typeof value["id"] !== "string") {
    return null;
  }
  const result = parseRpcResult(value);
  if (result === null) {
    return null;
  }
  if (value["refusal"] === undefined) {
    return { kind: "response", id: value["id"], ...result };
  }
  const refusal = parseRpcError(value["refusal"]);
  return refusal?.name === PLUGIN_HOST_UNAVAILABLE ? { kind: "response", id: value["id"], refusal, ...result } : null;
}

function parseWorkerBridge(value: Readonly<Record<string, unknown>>): WorkerBrokerMessage | null {
  return typeof value["id"] === "string" &&
    typeof value["authorityId"] === "string" &&
    typeof value["operation"] === "string" &&
    isBridgeOperation(value["operation"]) &&
    Array.isArray(value["args"])
    ? { kind: "bridge", id: value["id"], authorityId: value["authorityId"], operation: value["operation"], args: value["args"] }
    : null;
}

function parseWorkerSyncBridge(value: Readonly<Record<string, unknown>>): WorkerBrokerMessage | null {
  return typeof value["authorityId"] === "string" &&
    typeof value["operation"] === "string" &&
    isSyncOperation(value["operation"]) &&
    Array.isArray(value["args"]) &&
    value["control"] instanceof SharedArrayBuffer &&
    value["control"].byteLength === Int32Array.BYTES_PER_ELEMENT * 2 &&
    value["result"] instanceof SharedArrayBuffer &&
    value["result"].byteLength === PLUGIN_BROKER_SYNC_RESULT_BYTES
    ? {
        kind: "sync-bridge",
        authorityId: value["authorityId"],
        operation: value["operation"],
        args: value["args"],
        control: value["control"],
        result: value["result"],
      }
    : null;
}

function parseWorkerLog(value: Readonly<Record<string, unknown>>): WorkerBrokerMessage | null {
  return typeof value["label"] === "string" && isPluginLogLevel(value["level"]) && typeof value["message"] === "string"
    ? { kind: "log", label: value["label"], level: value["level"], message: value["message"] }
    : null;
}

/** Validate the untyped worker_threads message before the broker trusts its routing fields. */
export function parseWorkerBrokerMessage(message: unknown): WorkerBrokerMessage | null {
  if (!isRecord(message) || typeof message["kind"] !== "string") {
    return null;
  }
  if (message["kind"] === "ready") {
    return { kind: "ready" };
  }
  if (message["kind"] === "bridge-cancel") {
    return typeof message["id"] === "string" ? { kind: "bridge-cancel", id: message["id"] } : null;
  }
  if (message["kind"] === "bridge") {
    return parseWorkerBridge(message);
  }
  if (message["kind"] === "sync-bridge") {
    return parseWorkerSyncBridge(message);
  }
  if (message["kind"] === "log") {
    return parseWorkerLog(message);
  }
  if (message["kind"] === "authority-released") {
    return typeof message["authorityId"] === "string" ? { kind: "authority-released", authorityId: message["authorityId"] } : null;
  }
  return message["kind"] === "response" ? parseCommandResponse(message) : null;
}

/** A {@link PLUGIN_HOST_UNAVAILABLE} refusal that says why in its code, which crosses every hop and reaches the guest
 *  beside its name, so a plugin tells a full channel from a lost host without reading the message. */
export class CodedHostUnavailableError extends Error {
  readonly code: PluginHostRefusalCode;
  constructor(code: PluginHostRefusalCode, message: string) {
    super(message);
    this.name = PLUGIN_HOST_UNAVAILABLE;
    this.code = code;
  }
}

/** A failed model call as the guest reads it: the fixed sentence under the name `Error`, with the failure's kind and
 *  whether a retry may succeed. The upstream text, the reset time, the provider and the model stay in the server. */
export class PluginLlmFailureError extends Error {
  readonly kind: PluginLlmFailureKind;
  readonly retryable: boolean;
  constructor(kind: PluginLlmFailureKind, retryable: boolean) {
    super(PLUGIN_UI_HOST_CALL_FAILED);
    this.kind = kind;
    this.retryable = retryable;
  }
}

export function rpcError(error: unknown): RpcError {
  if (error instanceof CodedHostUnavailableError) {
    return { name: error.name, message: error.message, code: error.code };
  }
  if (error instanceof PluginLlmFailureError) {
    return { name: error.name, message: error.message, llmFailure: { kind: error.kind, retryable: error.retryable } };
  }
  if (error instanceof PluginHostDeadlineError) {
    const { hostFunction, deadlineMs, guestCause } = error;
    return { name: error.name, message: error.message, hostDeadline: { hostFunction, deadlineMs, ...(guestCause === undefined ? {} : { guestCause }) } };
  }
  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }
  return { name: "Error", message: String(error) };
}

export function fromRpcError(error: RpcError | undefined, fallback: string): Error {
  if (error === undefined) {
    return new Error(fallback);
  }
  if (error.code !== undefined) {
    return new CodedHostUnavailableError(error.code, error.message);
  }
  if (error.llmFailure !== undefined) {
    return new PluginLlmFailureError(error.llmFailure.kind, error.llmFailure.retryable);
  }
  if (error.hostDeadline !== undefined) {
    return new PluginHostDeadlineError(error.hostDeadline.hostFunction, error.hostDeadline.deadlineMs, error.hostDeadline.guestCause);
  }
  // The ended mark is the host's: a guest's own error never crosses under its name (the port rethrows it by message).
  if (error.name === PLUGIN_INVOCATION_ENDED) {
    return new PluginInvocationEndedError(error.message);
  }
  if (error.name === PLUGIN_RUNTIME_LOST) {
    return new PluginRuntimeLostError(error.message);
  }
  const restored = new Error(error.message);
  restored.name = error.name;
  return restored;
}

// A host-call deadline off the wire: a call name, a positive bound and an optional cause text, or nothing; anything else
// refuses the whole error.
function parseHostDeadline(value: unknown): RpcError["hostDeadline"] | null {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value) || typeof value["hostFunction"] !== "string" || typeof value["deadlineMs"] !== "number" || !(value["deadlineMs"] > 0)) {
    return null;
  }
  const guestCause = value["guestCause"];
  if (guestCause !== undefined && typeof guestCause !== "string") {
    return null;
  }
  return { hostFunction: value["hostFunction"], deadlineMs: value["deadlineMs"], ...(guestCause === undefined ? {} : { guestCause }) };
}

// A model-call failure off the wire: a known kind and a boolean, or nothing; anything else refuses the whole error.
function parseLlmFailure(value: unknown): RpcError["llmFailure"] | null {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value) || typeof value["retryable"] !== "boolean") {
    return null;
  }
  const kind = PLUGIN_LLM_FAILURE_KINDS.find((known) => known === value["kind"]);
  return kind === undefined ? null : { kind, retryable: value["retryable"] };
}

// A refusal code off the wire: only a host-unavailable refusal carries one, and only a code the host mints.
function parseRefusalCode(name: string, code: unknown): PluginHostRefusalCode | null | undefined {
  if (code === undefined) {
    return undefined;
  }
  return name === PLUGIN_HOST_UNAVAILABLE ? (PLUGIN_HOST_REFUSAL_CODES.find((known) => known === code) ?? null) : null;
}

export function isBridgeOperation(value: string): value is PluginBridgeOperation {
  return PLUGIN_BRIDGE_OPERATIONS.some((operation) => operation === value);
}

function isSyncOperation(value: string): value is PluginSyncOperation {
  return PLUGIN_SYNC_OPERATIONS.some((operation) => operation === value);
}

function isCommandOperation(value: string): value is PluginCommandOperation {
  return PLUGIN_COMMAND_OPERATIONS.some((operation) => operation === value);
}

function isPluginLogLevel(value: unknown): value is PluginLogLevel {
  return typeof value === "string" && PLUGIN_LOG_LEVELS.some((level) => level === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseParentBridgeResult(value: Readonly<Record<string, unknown>>): ParentBrokerMessage | null {
  if (typeof value["id"] !== "string") {
    return null;
  }
  const result = parseRpcResult(value);
  return result === null ? null : { kind: "bridge-result", id: value["id"], ...result };
}

function parseParentCommand(value: Readonly<Record<string, unknown>>): ParentBrokerMessage | null {
  if (typeof value["id"] !== "string" || typeof value["operation"] !== "string") {
    return null;
  }
  if (!isCommandOperation(value["operation"])) {
    return null;
  }
  if (
    typeof value["runtimeId"] !== "string" ||
    value["runtimeId"].length < PROCESS_ID_MIN_CHARS ||
    typeof value["authorityId"] !== "string" ||
    value["authorityId"].length < PROCESS_ID_MIN_CHARS
  ) {
    return null;
  }
  return {
    kind: "command",
    id: value["id"],
    operation: value["operation"],
    runtimeId: value["runtimeId"],
    authorityId: value["authorityId"],
    value: value["value"],
  };
}

export function parseParentBrokerMessage(message: unknown): ParentBrokerMessage | null {
  if (!isRecord(message) || typeof message["kind"] !== "string") {
    return null;
  }
  if (message["kind"] === "bridge-cancel") {
    return typeof message["id"] === "string" ? { kind: "bridge-cancel", id: message["id"] } : null;
  }
  if (message["kind"] === "bridge-result") {
    return parseParentBridgeResult(message);
  }
  if (message["kind"] === "runtime-forgotten") {
    return typeof message["runtimeId"] === "string" ? { kind: "runtime-forgotten", runtimeId: message["runtimeId"] } : null;
  }
  if (message["kind"] === "end-runtime" || message["kind"] === "cancel-command") {
    return typeof message["runtimeId"] === "string" && typeof message["commandId"] === "string"
      ? { kind: message["kind"], runtimeId: message["runtimeId"], commandId: message["commandId"] }
      : null;
  }
  return message["kind"] === "command" ? parseParentCommand(message) : null;
}

function parseRpcResult(value: Readonly<Record<string, unknown>>): RpcResult | null {
  if (value["ok"] === true) {
    return value["error"] === undefined ? { ok: true, value: value["value"] } : null;
  }
  if (value["ok"] !== false || value["value"] !== undefined) {
    return null;
  }
  const error = parseRpcError(value["error"]);
  return error === undefined ? null : { ok: false, error };
}

function parseBrokerBridge(value: Readonly<Record<string, unknown>>): BrokerParentMessage | null {
  if (
    typeof value["id"] !== "string" ||
    typeof value["runtimeId"] !== "string" ||
    typeof value["authorityId"] !== "string" ||
    typeof value["operation"] !== "string" ||
    !(isBridgeOperation(value["operation"]) || isSyncOperation(value["operation"])) ||
    !Array.isArray(value["args"])
  ) {
    return null;
  }
  return {
    kind: "bridge",
    id: value["id"],
    runtimeId: value["runtimeId"],
    authorityId: value["authorityId"],
    operation: value["operation"],
    args: value["args"],
  };
}

function parseBrokerLog(value: Readonly<Record<string, unknown>>): BrokerParentMessage | null {
  if (
    typeof value["runtimeId"] !== "string" ||
    typeof value["label"] !== "string" ||
    !isPluginLogLevel(value["level"]) ||
    typeof value["message"] !== "string"
  ) {
    return null;
  }
  return {
    kind: "log",
    runtimeId: value["runtimeId"],
    label: value["label"],
    level: value["level"],
    message: value["message"],
  };
}

function parseBrokerRuntimeCrashed(value: Readonly<Record<string, unknown>>): BrokerParentMessage | null {
  const error = parseRpcError(value["error"]);
  return typeof value["runtimeId"] === "string" && error !== undefined ? { kind: "runtime-crashed", runtimeId: value["runtimeId"], error } : null;
}

function parseBrokerRuntimeEnded(value: Readonly<Record<string, unknown>>): BrokerParentMessage | null {
  if (typeof value["runtimeId"] !== "string") {
    return null;
  }
  if (value["error"] === undefined) {
    return { kind: "runtime-ended", runtimeId: value["runtimeId"] };
  }
  const error = parseRpcError(value["error"]);
  return error === undefined ? null : { kind: "runtime-ended", runtimeId: value["runtimeId"], error };
}

function parseBrokerAuthorityReleased(value: Readonly<Record<string, unknown>>): BrokerParentMessage | null {
  return typeof value["runtimeId"] === "string" && typeof value["authorityId"] === "string"
    ? { kind: "authority-released", runtimeId: value["runtimeId"], authorityId: value["authorityId"] }
    : null;
}

function parseBrokerRuntimeMessage(kind: string, value: Readonly<Record<string, unknown>>): BrokerParentMessage | null {
  if (kind === "runtime-crashed") {
    return parseBrokerRuntimeCrashed(value);
  }
  if (kind === "runtime-ended") {
    return parseBrokerRuntimeEnded(value);
  }
  if (kind === "log") {
    return parseBrokerLog(value);
  }
  return kind === "authority-released" ? parseBrokerAuthorityReleased(value) : null;
}

export function parseBrokerParentMessage(message: unknown): BrokerParentMessage | null {
  if (!isRecord(message) || typeof message["kind"] !== "string") {
    return null;
  }
  if (message["kind"] === "response") {
    return parseCommandResponse(message);
  }
  if (message["kind"] === "bridge") {
    return parseBrokerBridge(message);
  }
  if (message["kind"] === "bridge-cancel") {
    return typeof message["id"] === "string" ? { kind: "bridge-cancel", id: message["id"] } : null;
  }
  return parseBrokerRuntimeMessage(message["kind"], message);
}

/** An error off the wire, or undefined when it is not one. */
export function parseRpcError(errorValue: unknown): RpcError | undefined {
  if (!isRecord(errorValue) || typeof errorValue["name"] !== "string" || typeof errorValue["message"] !== "string") {
    return;
  }
  const code = parseRefusalCode(errorValue["name"], errorValue["code"]);
  const llmFailure = parseLlmFailure(errorValue["llmFailure"]);
  const hostDeadline = parseHostDeadline(errorValue["hostDeadline"]);
  if (code === null || llmFailure === null || hostDeadline === null) {
    return;
  }
  return {
    name: errorValue["name"],
    message: errorValue["message"],
    ...(code === undefined ? {} : { code }),
    ...(llmFailure === undefined ? {} : { llmFailure }),
    ...(hostDeadline === undefined ? {} : { hostDeadline }),
  };
}

const BYTE_TAG = "$orbBytes";
const UNDEFINED_TAG = "$orbUndefined";
// Guest data must never decode as a tag, so every data key in this reserved prefix crosses escaped. A bare
// reserved key on the wire is therefore always the encoder's own tag. Escaping the key adds no nesting, so
// `PROCESS_VALUE_MAX_DEPTH` keeps its meaning for marker-shaped data.
const RESERVED_KEY_PREFIX = "$orb";
const ESCAPED_KEY_PREFIX = `${RESERVED_KEY_PREFIX}Escaped:`;
const PROCESS_VALUE_MAX_DEPTH = 128;

function encodeKey(key: string): string {
  return key.startsWith(RESERVED_KEY_PREFIX) ? `${ESCAPED_KEY_PREFIX}${key}` : key;
}

function decodeKey(key: string): string {
  return key.startsWith(ESCAPED_KEY_PREFIX) ? key.slice(ESCAPED_KEY_PREFIX.length) : key;
}

function encodeAtDepth(value: unknown, depth: number): unknown {
  if (depth > PROCESS_VALUE_MAX_DEPTH) {
    throw new RangeError(`plugin broker: process value exceeds depth ${PROCESS_VALUE_MAX_DEPTH}`);
  }
  if (value === undefined) {
    return { [UNDEFINED_TAG]: true };
  }
  if (value instanceof Uint8Array) {
    return { [BYTE_TAG]: Buffer.from(value).toString("base64") };
  }
  if (Array.isArray(value)) {
    return value.map((child) => encodeAtDepth(child, depth + 1));
  }
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [encodeKey(key), encodeAtDepth(child, depth + 1)]));
  }
  return value;
}

export function encodeProcessValue(value: unknown): unknown {
  return encodeAtDepth(value, 0);
}

function decodeAtDepth(encoded: unknown, depth: number): unknown {
  if (depth > PROCESS_VALUE_MAX_DEPTH) {
    throw new RangeError(`plugin broker: process value exceeds depth ${PROCESS_VALUE_MAX_DEPTH}`);
  }
  if (Array.isArray(encoded)) {
    return encoded.map((child) => decodeAtDepth(child, depth + 1));
  }
  if (!isRecord(encoded)) {
    return encoded;
  }
  if (encoded[UNDEFINED_TAG] === true && Object.keys(encoded).length === 1) {
    return;
  }
  if (typeof encoded[BYTE_TAG] === "string" && Object.keys(encoded).length === 1) {
    return Uint8Array.from(Buffer.from(encoded[BYTE_TAG], "base64"));
  }
  return Object.fromEntries(Object.entries(encoded).map(([key, child]) => [decodeKey(key), decodeAtDepth(child, depth + 1)]));
}

export function decodeProcessValue(value: unknown): unknown {
  return decodeAtDepth(value, 0);
}

export function serializeMessage(value: ParentBrokerMessage | BrokerParentMessage): string {
  const serialized = `${JSON.stringify(encodeProcessValue(value))}\n`;
  if (Buffer.byteLength(serialized, "utf8") > PLUGIN_BROKER_MESSAGE_MAX_BYTES) {
    throw new RangeError(`plugin broker: message exceeds ${PLUGIN_BROKER_MESSAGE_MAX_BYTES}-byte cap`);
  }
  return serialized;
}

export function parseMessageLine(line: string): unknown {
  if (Buffer.byteLength(line, "utf8") > PLUGIN_BROKER_MESSAGE_MAX_BYTES) {
    throw new RangeError(`plugin broker: message exceeds ${PLUGIN_BROKER_MESSAGE_MAX_BYTES}-byte cap`);
  }
  return decodeProcessValue(JSON.parse(line));
}

/** The result a bridge call gets when a full channel refused it or its result. */
export function channelFullBridgeResult(id: string): Extract<ParentBrokerMessage, { readonly kind: "bridge-result" }> {
  return { kind: "bridge-result", id, ok: false, error: channelFullError() };
}

/** The answer a command gets when a full channel refused it or its answer. */
export function channelFullResponse(id: string): Extract<BrokerParentMessage, { readonly kind: "response" }> {
  return { kind: "response", id, ok: false, error: channelFullError() };
}

function channelFullError(): RpcError {
  return { name: PLUGIN_HOST_UNAVAILABLE, message: PLUGIN_CHANNEL_FULL, code: PLUGIN_CHANNEL_FULL_CODE };
}
