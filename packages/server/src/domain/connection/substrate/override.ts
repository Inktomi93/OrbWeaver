/** Why a connection on the hosted service `providerLabel` declares no server parameters: its server is the vendor's, not
 *  the user's, so only the fields the app sends reach it. */
export function hostedServerParamsText(providerLabel: string): string {
  return `${providerLabel} is a hosted service, so it takes no server parameters. Only your own server does`;
}
