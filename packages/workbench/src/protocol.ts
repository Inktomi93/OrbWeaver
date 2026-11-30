// The messages between the host and the bash child process. Everything the child sends is parsed here: a script that
// escaped the interpreter holds the child, so its messages are untrusted input. The host builds the seed and its
// replies; the child parses them too, before any script runs.
import { z } from "zod";
import { HOST_COMMANDS, READ_ONLY_MOUNTS } from "./contract/index.ts";
import { OUTPUT_CHARS_MAX, WORK_FILES_MAX, WORK_PATH_CHARS_MAX } from "./limits.ts";

/** Arguments one host command request may carry. */
export const ARGS_MAX = 256;
/** The longest host command argument, in UTF-16 units. */
export const ARG_CHARS_MAX = 4096;
/** The longest script a `js` request may carry, in UTF-16 units. */
export const SOURCE_CHARS_MAX = 1_048_576;
const DETAIL_CHARS_MAX = 1024;

const fileEntrySchema = z.tuple([z.string().max(WORK_PATH_CHARS_MAX), z.custom<Uint8Array>((value) => value instanceof Uint8Array)]).readonly();
const fileListSchema = z.array(fileEntrySchema).max(WORK_FILES_MAX).readonly();
const outputSchema = z.string().max(OUTPUT_CHARS_MAX);

/** One file as it crosses the port: its workspace path and bytes. */
export type FileEntry = z.output<typeof fileEntrySchema>;

/** What the host hands a fresh bash child. `interpreterTimeMs` is just-bash's own wall limit, set past the host's
 *  deadline so the host's stop always ends the run. */
export const bashSeedSchema = z.strictObject({
  kind: z.literal("seed"),
  work: fileListSchema,
  mounts: z.record(z.enum(READ_ONLY_MOUNTS), fileListSchema),
  script: z.string(),
  interpreterTimeMs: z.int().positive(),
});
export type BashSeed = z.output<typeof bashSeedSchema>;

/** The host's answer to one host command. */
const hostCommandReplySchema = z.strictObject({
  kind: z.literal("host-result"),
  id: z.int().nonnegative(),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.int(),
  /** The snapshot a `git checkout` re-seeds /work from. */
  files: fileListSchema.optional(),
});
export type HostCommandReply = z.output<typeof hostCommandReplySchema>;

/** A message from the host to the bash child: the seed once, then one reply per host command. */
export const hostMessageSchema = z.discriminatedUnion("kind", [bashSeedSchema, hostCommandReplySchema]);

const hostCommandSchema = z.strictObject({
  kind: z.literal("host-command"),
  id: z.int().nonnegative(),
  command: z.enum(HOST_COMMANDS),
  args: z.array(z.string().max(ARG_CHARS_MAX)).max(ARGS_MAX).readonly(),
  source: z.string().max(SOURCE_CHARS_MAX).optional(),
  files: fileListSchema.optional(),
});

const finishedSchema = z.strictObject({
  kind: z.literal("finished"),
  stdout: outputSchema,
  stderr: outputSchema,
  exitCode: z.int(),
  /** Whether the script read a /work file's contents, so its output may hold text the model edits against. */
  readWork: z.boolean(),
  written: fileListSchema,
  removed: z.array(z.string().max(WORK_PATH_CHARS_MAX)).max(WORK_FILES_MAX).readonly(),
});

// The child refuses to run a script when just-bash's defense-in-depth layer reports less than full protection.
const unprotectedSchema = z.strictObject({ kind: z.literal("unprotected"), detail: z.string().max(DETAIL_CHARS_MAX) });

/** A message from the bash child. */
export const childMessageSchema = z.discriminatedUnion("kind", [hostCommandSchema, finishedSchema, unprotectedSchema]);
export type ChildMessage = z.output<typeof childMessageSchema>;
export type HostCommandRequest = Extract<ChildMessage, { readonly kind: "host-command" }>;
