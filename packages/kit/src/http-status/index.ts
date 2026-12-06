// The HTTP status codes the server, inference, client and tooling send or branch on, named as RFC 9110 names them.
// Zero imports, so a Node-side spec, a browser module and a Playwright config all read the same constant.

/** One named code per status the workspace sends, answers or branches on. */
export const HTTP_STATUS = {
  ok: 200,
  accepted: 202,
  noContent: 204,
  resetContent: 205,
  movedPermanently: 301,
  found: 302,
  badRequest: 400,
  unauthorized: 401,
  paymentRequired: 402,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  notAcceptable: 406,
  requestTimeout: 408,
  conflict: 409,
  contentTooLarge: 413,
  unsupportedMediaType: 415,
  misdirectedRequest: 421,
  unprocessableContent: 422,
  tooManyRequests: 429,
  unavailableForLegalReasons: 451,
  internalServerError: 500,
  notImplemented: 501,
  badGateway: 502,
  serviceUnavailable: 503,
  gatewayTimeout: 504,
} as const;

/** The highest code RFC 9110 assigns a class to. */
export const HTTP_STATUS_MAX = 599;

/** The first code of each status class, for a range check such as `status >= HTTP_STATUS_CLASS.serverError`. */
export const HTTP_STATUS_CLASS = {
  success: 200,
  redirection: 300,
  clientError: 400,
  serverError: 500,
} as const;
