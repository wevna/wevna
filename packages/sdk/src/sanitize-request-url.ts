// Redacts secrets in the query string of an incoming request's URL.
//
// Password-reset links, signed URLs and webhook endpoints all put a token in
// the query, and a recorded event ends up in the live stream and in recording
// files people attach to bug reports.
//
// The rules are the ones @wevna/plugin-fetch applies to outgoing URLs, and the
// same fixture holds both to them. They are repeated here rather than imported
// because the plugin depends on this package, not the other way round. See
// packages/plugin-fetch/src/sanitize-url.ts for why there are two lists.

const SENSITIVE_SUBSTRINGS = [
  "token",
  "secret",
  "password",
  "passwd",
  "credential",
  "signature",
  "authorization",
  "authentication",
];

const SENSITIVE_WORDS = new Set(["key", "keys", "sig", "apikey", "pwd", "auth"]);

const REDACTED = encodeURIComponent("[redacted]");

function isSensitive(name: string): boolean {
  const collapsed = name.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
  if (SENSITIVE_SUBSTRINGS.some((pattern) => collapsed.includes(pattern))) {
    return true;
  }
  return name
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => SENSITIVE_WORDS.has(word));
}

// URLSearchParams rather than decodeURIComponent, which throws on a name that is
// not valid percent-encoding. This decodes what it can, exactly as the plugin
// does, so `%zz%74oken` is still recognized as a token.
function decodeName(name: string): string {
  return new URLSearchParams(`${name}=`).keys().next().value ?? name;
}

// Works on the text instead of parsing with URL. An incoming target is usually
// only a path, which URL cannot parse alone, and parsing would also normalize
// it. The developer should see the URL their server was actually sent, with
// nothing changed except the values that are hidden.
export function sanitizeRequestUrl(url: string): string {
  // `GET http://user:pass@host/` is a legal request line, sent to proxies.
  const target = url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, "$1");

  const queryStart = target.indexOf("?");
  if (queryStart === -1) {
    return target;
  }
  const fragmentStart = target.indexOf("#", queryStart);
  const queryEnd = fragmentStart === -1 ? target.length : fragmentStart;

  const query = target
    .slice(queryStart + 1, queryEnd)
    .split("&")
    .map((pair) => {
      const separator = pair.indexOf("=");
      if (separator === -1) {
        return pair;
      }
      const name = pair.slice(0, separator);
      return isSensitive(decodeName(name)) ? `${name}=${REDACTED}` : pair;
    })
    .join("&");

  return `${target.slice(0, queryStart)}?${query}${target.slice(queryEnd)}`;
}
