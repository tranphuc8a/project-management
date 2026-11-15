/**
 * Masks secrets in text the portal shows or sends (Constitution V: "mask
 * secrets in logs, terminal output"): passwords and tokens embedded in URLs
 * (https://user:token@host), and the values of secret-looking options and
 * variables (--password=…, API_KEY=…). Best effort by pattern — it narrows
 * what leaks into views and logs; it is not a guarantee.
 */
const URL_CREDENTIALS = /([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi;
const SECRET_ASSIGNMENT =
  /((?:--?|\b)[\w.-]*(?:password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credential)[\w.-]*\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"']+)/gi;
const SECRET_FLAG_VALUE =
  /((?:^|\s)--?(?:password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key)\s+)("[^"]*"|'[^']*'|[^\s-][^\s]*)/gi;

export function redactSecrets(text: string): string {
  return text
    .replace(URL_CREDENTIALS, "$1:***@")
    .replace(SECRET_ASSIGNMENT, "$1***")
    .replace(SECRET_FLAG_VALUE, "$1***");
}
