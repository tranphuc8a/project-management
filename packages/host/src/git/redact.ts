const SECRET_QUERY_KEYS =
  /([?&](?:access_token|token|password|passwd|secret|api[_-]?key|key|auth)=)[^&#\s]*/gi;
const SSH_SCHEMES = new Set(['ssh', 'git+ssh', 'ssh+git']);

function maskUserInfo(scheme: string, userInfo: string): string {
  const separator = userInfo.indexOf(':');
  if (SSH_SCHEMES.has(scheme.toLowerCase())) {
    // `ssh://git@host` carries no secret; only an inline password does.
    return separator === -1 ? userInfo : `${userInfo.slice(0, separator)}:***`;
  }
  // For http(s)/ftp the user part is frequently the token itself (`https://ghp_xxx@host`).
  return '***';
}

/**
 * Masks credentials embedded in a remote URL: `https://user:token@host/x` becomes
 * `https://***@host/x`. scp-like addresses (`git@host:path`) carry no credentials and are kept.
 */
export function redactRemoteUrl(url: string): string {
  return redactUrlCredentials(url);
}

/** Masks URL credentials and secret-looking query parameters anywhere inside free text. */
export function redactUrlCredentials(text: string): string {
  return text
    .replace(
      /([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^\s/?#]*)@/g,
      (_match, scheme: string, userInfo: string) =>
        `${scheme}://${maskUserInfo(scheme, userInfo)}@`,
    )
    .replace(SECRET_QUERY_KEYS, '$1***');
}
