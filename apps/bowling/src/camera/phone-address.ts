/** Parsing and normalisation for the phone camera's signalling base URL. */

export const DEFAULT_PHONE_PORT = 8765;

/**
 * Accepts the forms a player is likely to type:
 *
 *   192.168.1.42
 *   192.168.1.42:8765
 *   http://192.168.1.42:8765
 *   http://192.168.1.42:8765/
 *
 * Returns the origin without a trailing slash, or `undefined` when the input
 * cannot be a phone signalling URL.
 */
export const normalizePhoneUrl = (input: string): string | undefined => {
  const trimmed = input.trim();
  if (trimmed === "") return undefined;

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `http://${trimmed}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return undefined;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (url.hostname === "") return undefined;

  if (url.port === "" && url.protocol === "http:") {
    url.port = String(DEFAULT_PHONE_PORT);
  }

  return url.origin;
};

/** The phone app's one-shot SDP offer endpoint. */
export const phoneOfferUrl = (baseUrl: string): string => `${baseUrl}/offer`;

/** The phone app's JPEG fallback, one port above the HTTP signalling port. */
export const phoneWebSocketUrl = (baseUrl: string): string => {
  const url = new URL(baseUrl);
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.port = String(port + 1);
  url.pathname = "/camera";
  url.search = "";
  url.hash = "";
  return url.toString();
};
