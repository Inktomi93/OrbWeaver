// Storage adapter contracts are server-only injected capabilities, never application wire shapes.
import type { FileHandle } from "node:fs/promises";
import type { VariantKind } from "@orb/contracts/assets";
import type { ClaudeRuntimeScope, InferenceDeps } from "@orb/inference";
import type { UserId } from "@orb/kit/ids";

export interface UserRuntimeDirs {
  /** The path — created on first read (0700), so a spawn never races a missing directory. */
  readonly dirFor: InferenceDeps["userRuntimeDir"];
  /** Remove one scope's directory: the owner's subscription directory once no subscription key of theirs remains, or one
   *  API key's when that key is replaced or deleted (D372). */
  readonly remove: (ownerId: UserId, scope: ClaudeRuntimeScope) => void;
  /** The empty working directory every agent-sdk spawn starts in (created on first read, 0700). */
  readonly spawnCwd: InferenceDeps["agentSdkCwd"];
  /** The plugin directory every agent-sdk spawn loads; each read rewrites a file that is missing or differs. */
  readonly spawnPlugin: InferenceDeps["agentSdkPlugin"];
}

export interface PutResult {
  hash: string;
  size: number;
}

export interface Cas {
  putBytes: (ownerId: UserId, bytes: Uint8Array, now: number) => Promise<PutResult>;
  exists: (ownerId: UserId, hash: string) => Promise<boolean>;
  /** Read counterpart of putBytes's mtime bump — collectGarbage's grace window compares this to skip a just-put-but-not-yet-linked blob. */
  mtimeMs: (ownerId: UserId, hash: string) => Promise<number | undefined>;
  read: (ownerId: UserId, hash: string) => Promise<Uint8Array>;
  verify: (ownerId: UserId, hash: string) => Promise<boolean>;
  remove: (ownerId: UserId, hash: string) => Promise<void>;
  listHashes: (ownerId: UserId) => AsyncIterable<string>;
  listOwners: () => AsyncIterable<UserId>;
}

export interface VariantKey {
  readonly kind: VariantKind;
  readonly width: number;
  /** The lossy-encoder quality the variant was encoded at (item 6). FOLDED INTO THE CACHE FILENAME so an
   *  admin change to AppSettings.imageVariantQuality yields a DIFFERENT key → a fresh encode, never a
   *  stale-quality variant served forever. A missing/legacy entry (pre-quality filename) simply misses → recompute. */
  readonly quality: number;
}

export interface VariantCache {
  read: (ownerId: UserId, hash: string, variant: VariantKey) => Promise<Uint8Array | undefined>;
  put: (ownerId: UserId, hash: string, variant: VariantKey, bytes: Uint8Array) => Promise<void>;
  /** GC/reap hook, paired with `cas.remove(owner, hash)`. */
  removeAll: (ownerId: UserId, hash: string) => Promise<void>;
}

export interface ZipEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** One entry recovered from an untrusted archive after the belt battery passed and it was staged to disk. */
export interface StagedEntry {
  readonly path: string;
  readonly read: () => Promise<Uint8Array>;
}

/** The caller disposes a staged archive in finally to remove its staging directory. */
export interface StagedArchive {
  readonly entries: readonly StagedEntry[];
  readonly dispose: () => Promise<void>;
}

/** An archive `extractZip` accepts: bytes in memory, a stream it buffers under the cap, or an open staged
 *  file it reads by position under the cap, so a disk-staged backup is never held in memory whole. */
export type ZipSource = Uint8Array | ReadableStream<Uint8Array> | AsyncIterable<Uint8Array> | FileHandle;

export interface ExtractOptions {
  readonly maxTotalBytes?: number;
  readonly maxEntryBytes?: number;
  readonly maxTotalDecompressedBytes?: number;
  readonly maxEntries?: number;
  readonly stagingRoot?: string;
}
