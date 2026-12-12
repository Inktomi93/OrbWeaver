// The platform globals the ISO world needs and its lib does not declare: the WHATWG `URL` type portable dependency
// declarations name, and the `DOMException` class every supported runtime throws.
import type { URL as WhatwgURL } from "whatwg-url";

declare global {
  type URL = WhatwgURL;
  // Node and every supported browser throw this platform exception (an abort, a timeout, a refused storage access); its
  // `name` is the specified error code, so an iso catch narrows to the class before it reads the code.
  interface DOMException extends Error {
    readonly name: string;
  }
  var DOMException: { readonly prototype: DOMException; new (message?: string, name?: string): DOMException };
}
