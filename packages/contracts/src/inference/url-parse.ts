// The WHATWG URL parser, a global in both the browser and Node. Contracts declares no host types, so the members read
// here are declared once. A hand-split host would disagree with the parser `fetch` dials through on a crafted URL.

interface ParsedUrl {
  readonly host: string;
  readonly href: string;
  readonly protocol: string;
  readonly username: string;
  readonly password: string;
  readonly search: string;
  readonly hash: string;
}

declare const URL: { readonly parse: (url: string, base?: string) => ParsedUrl | null };

/** `URL.parse`: the parsed URL, or `null` for text the parser refuses. A relative `url` resolves against `base`. */
export function parseUrl(url: string, base?: string): ParsedUrl | null {
  return URL.parse(url, base);
}
