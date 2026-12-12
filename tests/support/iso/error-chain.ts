import { causeChain } from "@orb/kit/error-message";

/** Every message down an error's `cause` chain, outermost first, up to the first link that is not an `Error`: what a
 *  logger that folds causes into its line would print. A case that proves a secret stays out of the logs reads this list. */
export function errorChainMessages(error: unknown): string[] {
  const messages: string[] = [];
  for (const link of causeChain(error)) {
    if (!(link instanceof Error)) {
      break;
    }
    messages.push(link.message);
  }
  return messages;
}
