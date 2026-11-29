// The messages between the host and the bash Worker. Everything the Worker sends is parsed here: a script that escaped
// the interpreter holds the Worker, so its messages are untrusted input. The host builds the seed and its replies; the
// Worker parses the seed too, before any script runs.
import { z } from "zod";
import { HOST_COMMANDS, READ_ONLY_MOUNTS } from "./contract/index.ts";
import { OUTPUT_CHARS_MAX, WORK_FILES_MAX, WORK_PATH_CHARS_MAX } from "./limits.ts";

const ARGS_MAX = 256;
const ARG_CHARS_MAX = 4096;
const SOURCE_CHARS_MAX = 1_048_576;

const fileEntrySchema = z.tuple([z.string().max(WORK_PATH_CHARS_MAX), z.custom<Uint8Array>((value) => value instanceof Uint8Array)]).readonly();
const fileListSchema = z.array(fileEntrySchema).max(WORK_FILES_MAX).readonly();
const outputSchema = z.string().max(OUTPUT_CHARS_MAX);

/** One file as it crosses the port: its workspace path and bytes. */
export type FileEntry = z.output<typeof fileEntrySchema>;

/** What the host hands a fresh bash Worker. `interpreterTimeMs` is just-bash's own wall limit, set past the host's
 *  deadline so the host's stop always ends the run. */
export const bashWorkerSeedSchema = z.strictObject({
  work: fileListSchema,
  mounts: z.record(z.enum(READ_ONLY_MOUNTS), fileListSchema),
  script: z.string(),
  interpreterTimeMs: z.int().positive(),
});
export type BashWorkerSeed = z.output<typeof bashWorkerSeedSchema>;

/** The host's answer to one host command. */
export const hostCommandReplySchema = z.strictObject({
  kind: z.literal("host-result"),
  id: z.int().nonnegative(),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.int(),
});
export type HostCommandReply = z.output<typeof hostCommandReplySchema>;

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
  written: fileListSchema,
  removed: z.array(z.string().max(WORK_PATH_CHARS_MAX)).max(WORK_FILES_MAX).readonly(),
});

/** A message from the bash Worker, or the reason it is refused. */
export const workerMessageSchema = z.discriminatedUnion("kind", [hostCommandSchema, finishedSchema]);
export type WorkerMessage = z.output<typeof workerMessageSchema>;
export type HostCommandRequest = Extract<WorkerMessage, { readonly kind: "host-command" }>;
