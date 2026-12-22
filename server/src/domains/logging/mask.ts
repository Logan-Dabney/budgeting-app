// Blanks secrets in text for the log. The first guard is that whole error objects are never
// logged (log-service.ts); this one catches a secret inside a message.

const BLANK = '[hidden]';

// Shorter values (demo mode's "demo") are ordinary words, and blanking them would garble the log.
const MIN_SECRET_LENGTH = 8;

// Secrets that aren't settings: they are in the database, or made on the way.
const PATTERNS: [RegExp, string][] = [
  // The login in a web address, as in SimpleFIN's access address.
  [/(https?:\/\/)[^\s/?#]+@/gi, `$1${BLANK}@`],
  // Plaid's tokens.
  [/(?:access|public|link)-(?:sandbox|development|production)-[\w-]+/g, BLANK],
  // SimpleFIN's setup tokens: a web address in base64, or the address itself.
  [/aHR0cHM6Ly[\w+/=-]+/g, BLANK],
  [/(\/claim\/)[^\s"']+/g, `$1${BLANK}`],
  // A sign-in session (domains/auth/passkey-service.ts).
  [/\bs_[\w-]{43}/g, BLANK],
  // A login header.
  [/\b(Basic|Bearer)\s+[\w+/=.~-]{8,}/gi, `$1 ${BLANK}`],
];

export function maskSecrets(text: string, secrets: readonly string[]): string {
  let masked = text;
  const values = secrets
    .filter((secret) => secret.length >= MIN_SECRET_LENGTH)
    // As it is, as fetch trims a header, and as an address or JSON writes it.
    .flatMap((secret) => [secret, secret.trim(), encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)])
    // Longest first, so one secret inside another doesn't leave the rest of it.
    .sort((a, b) => b.length - a.length);
  for (const value of values) masked = masked.replaceAll(value, BLANK);
  for (const [pattern, blank] of PATTERNS) masked = masked.replace(pattern, blank);
  return masked;
}
