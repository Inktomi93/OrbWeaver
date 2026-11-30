// The framing between the host and a workbench child: a 4-byte big-endian length, then that many bytes of
// `v8.serialize` output. Frames travel on the child's stdin and stdout, plain pipes on every platform.
//
// SECURITY: the channel is a plain pipe, not Node's IPC channel. Node routes an IPC message whose `cmd` starts with
// `NODE_` to its own handler before any listener sees it, and a forged one raises an internal assertion that ends the
// parent. On a plain pipe the host reads only bytes, so everything the child sends reaches the host's own parse: a
// frame past the cap or bytes that do not deserialize end that child's run and nothing else.
import { deserialize, serialize } from "node:v8";

const LENGTH_BYTES = 4;

/** One frame: the length prefix, then the serialized value. */
export function encodeFrame(value: unknown): Uint8Array {
  const body = serialize(value);
  const frame = new Uint8Array(LENGTH_BYTES + body.byteLength);
  new DataView(frame.buffer).setUint32(0, body.byteLength);
  frame.set(body, LENGTH_BYTES);
  return frame;
}

/** Why a frame was refused; the reader takes no more after one. */
export class FrameError extends Error {
  override readonly name = "FrameError";
}

/** Reads frames from a byte stream, refusing one whose declared length passes `maxBytes`. */
export class FrameReader {
  // Chunks wait unjoined until they hold a whole frame, so a large frame is copied once, not once per chunk.
  #chunks: Uint8Array[] = [];
  #size = 0;
  // The bytes the next step needs: the length prefix, or the whole frame once its prefix is read.
  #needed = LENGTH_BYTES;
  readonly #maxBytes: number;

  constructor(maxBytes: number) {
    this.#maxBytes = maxBytes;
  }

  #join(): Uint8Array {
    const joined = new Uint8Array(this.#size);
    let offset = 0;
    for (const chunk of this.#chunks) {
      joined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    this.#chunks = [joined];
    return joined;
  }

  /**
   * Append `chunk` and return each value it completes, in order.
   * @throws {@link FrameError} for a frame past the cap or bytes that do not deserialize
   */
  push(chunk: Uint8Array): unknown[] {
    this.#chunks.push(chunk);
    this.#size += chunk.byteLength;
    const values: unknown[] = [];
    while (this.#size >= this.#needed) {
      const head = this.#join();
      const length = new DataView(head.buffer, head.byteOffset).getUint32(0);
      if (length > this.#maxBytes) {
        throw new FrameError(`a frame of ${String(length)} bytes passes the ${String(this.#maxBytes)} byte limit`);
      }
      if (this.#size < LENGTH_BYTES + length) {
        this.#needed = LENGTH_BYTES + length;
        break;
      }
      try {
        values.push(deserialize(head.subarray(LENGTH_BYTES, LENGTH_BYTES + length)));
      } catch (error) {
        throw new FrameError("a frame does not deserialize", { cause: error });
      }
      const rest = head.slice(LENGTH_BYTES + length);
      this.#chunks = [rest];
      this.#size = rest.byteLength;
      this.#needed = LENGTH_BYTES;
    }
    return values;
  }
}
