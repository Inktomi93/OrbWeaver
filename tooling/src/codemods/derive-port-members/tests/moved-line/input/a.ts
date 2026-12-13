import type { SessionsService } from "./door/service.ts";

// A line added above the planned member after the plan was keyed.
export interface MixedPort {
  readonly create: (input: string) => Promise<number>;
}
