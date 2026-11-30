// A child's end of the framed channel to the host: frames in on stdin, frames out on stdout (`frames.ts`).
import process from "node:process";
import { encodeFrame, FrameReader } from "./frames.ts";

// The host is trusted, so the child takes any frame length the prefix can state.
const HOST_FRAME_BYTES_MAX = 0xff_ff_ff_ff;

// Captured before any script runs, so the channel never depends on a global a script could reach.
const { stdin, stdout } = process;

/** Hand each frame the host sends to `onValue`. A frame that breaks the framing throws and ends this process. */
export function readHostFrames(onValue: (value: unknown) => void): void {
  const reader = new FrameReader(HOST_FRAME_BYTES_MAX);
  stdin.on("data", (chunk: Uint8Array) => {
    for (const value of reader.push(chunk)) {
      onValue(value);
    }
  });
}

/** Send one frame to the host. */
export function sendToHost(value: unknown): void {
  stdout.write(encodeFrame(value));
}

/** Send the last frame and close both directions, so the process exits once the frame is written. */
export function finishWithHost(value: unknown): void {
  stdin.destroy();
  stdout.end(encodeFrame(value));
}
