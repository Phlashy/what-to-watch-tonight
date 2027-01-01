/**
 * Keep API keys out of logs.
 *
 * TMDB and OMDb both take their key as a query parameter, so the request URL is
 * itself a secret. Any error that quotes the URL — `throw new Error(`${status}:
 * ${url}`)` — writes a live key into the pm2 error log and into the nightly
 * enrichment log, where it sits in plain text indefinitely. That is exactly how
 * the OMDb key ended up visible while reading those logs.
 *
 * Logs get copied into bug reports, pasted into chats and backed up, so redact at
 * the point the message is built rather than trusting every future caller to
 * remember.
 */

/** Query parameters whose value is a credential, matched case-insensitively. */
const SECRET_PARAMS = new Set([
  'apikey',
  'api_key',
  'api-key',
  'key',
  'token',
  'access_token',
  'auth',
  'password',
]);

/**
 * Return `url` with any credential query values replaced by `REDACTED`.
 *
 * Falls back to a regex for strings that aren't parseable URLs, so a caller can
 * pass anything without needing to check first. Never throws: a redaction helper
 * that can fail would turn a useful error into a confusing one.
 *
 * @param {string} url
 * @returns {string}
 */
function redactUrl(url) {
  if (!url) return url;
  const text = String(url);
  try {
    const parsed = new URL(text);
    let touched = false;
    for (const name of [...parsed.searchParams.keys()]) {
      if (SECRET_PARAMS.has(name.toLowerCase())) {
        parsed.searchParams.set(name, 'REDACTED');
        touched = true;
      }
    }
    return touched ? parsed.toString() : text;
  } catch {
    // Not a URL (a path, a fragment, something already mangled) — still scrub it.
    return text.replace(
      /([?&])(apikey|api_key|api-key|key|token|access_token|auth|password)=[^&#\s]*/gi,
      '$1$2=REDACTED'
    );
  }
}

module.exports = { redactUrl, SECRET_PARAMS };
