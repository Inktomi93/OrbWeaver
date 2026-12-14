import type { seedUserCredentialRows as produceCredential } from "./rows.ts";
import { seedUserCredentialRows } from "./rows.ts";

export type Credential = Awaited<ReturnType<typeof produceCredential>>;

export async function direct(): Promise<string> {
  return await seedUserCredentialRows("direct");
}

export async function late(): Promise<string> {
  const { seedUserCredentialRows } = await import("./rows.ts");
  return await seedUserCredentialRows("late");
}
