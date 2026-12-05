export type GitRemoteFailure = 'AUTH_FAILED' | 'REMOTE_UNREACHABLE';

const AUTH_PATTERNS: readonly RegExp[] = [
  /Permission denied \(/i,
  /Authentication failed/i,
  /could not read (?:Username|Password) for/i,
  /terminal prompts disabled/i,
  /Host key verification failed/i,
  /The requested URL returned error: (?:401|403)/i,
  /HTTP Basic: Access denied/i,
  /Invalid username or password/i,
  /Access denied/i,
  /no authentication methods? (?:available|left)/i,
  /Too many authentication failures/i,
];

const UNREACHABLE_PATTERNS: readonly RegExp[] = [
  /Could not resolve host/i,
  /Could not resolve hostname/i,
  /Name or service not known/i,
  /Temporary failure in name resolution/i,
  /Connection (?:refused|timed out|reset|closed)/i,
  /Network is unreachable/i,
  /No route to host/i,
  /Failed to connect to/i,
  /ssh: connect to host/i,
  /kex_exchange_identification/i,
  /unable to access '/i,
  /does not appear to be a git repository/i,
  /repository '.*' (?:not found|does not exist)/i,
  /Repository not found/i,
  /SSL certificate problem/i,
  /server certificate verification failed/i,
  /Could not read from remote repository/i,
  /early EOF/i,
  /RPC failed/i,
  /unable to connect to/i,
  /Operation timed out/i,
];

/**
 * Tells an authentication failure from an unreachable remote in git's (C locale) error output,
 * so the UI can say "check your SSH key / credential helper" instead of showing raw stderr.
 * Returns `null` when the failure is neither.
 */
export function classifyGitFailure(stderr: string): GitRemoteFailure | null {
  if (AUTH_PATTERNS.some((pattern) => pattern.test(stderr))) return 'AUTH_FAILED';
  if (UNREACHABLE_PATTERNS.some((pattern) => pattern.test(stderr))) return 'REMOTE_UNREACHABLE';
  return null;
}
