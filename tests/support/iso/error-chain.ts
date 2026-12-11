/** Every message down an error's `cause` chain, outermost first: what a logger that folds causes into its line would
 *  print. A case that proves a secret stays out of the logs reads this list. */
export function errorChainMessages(error: unknown): string[] {
  const messages: string[] = [];
  for (let link = error; link instanceof Error; link = link.cause) {
    messages.push(link.message);
  }
  return messages;
}
