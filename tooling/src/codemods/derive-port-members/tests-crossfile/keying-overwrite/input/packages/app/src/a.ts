import type { SessionsService } from "./door/service.ts";

export interface MixedPort {
  readonly create: (input: string) => Promise<number>;
}
