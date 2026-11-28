import { createHash, randomBytes } from 'node:crypto';
import type { GitOperationId } from '@dwp/contracts';
import type { ConfirmationFailureReason } from './errors';

export interface ConfirmationScope {
  projectId: string;
  operation: GitOperationId;
  /** Operation target (paths, ref, remote...). A token only works for exactly this binding. */
  binding: unknown;
  /** Digest of the repository state the user was shown. */
  fingerprint: string;
}

interface Entry {
  scope: { projectId: string; operation: GitOperationId; binding: string; fingerprint: string };
  expiresAt: number;
  consumed: boolean;
}

const MAX_ENTRIES = 500;

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/**
 * Issues and verifies single-use confirmation tokens. A token is bound to the project, the
 * operation and its arguments, and the repository state at issue time; it expires quickly and is
 * consumed the first time it is presented, whether or not it matches.
 */
export class ConfirmationTokenStore {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;
  private readonly ttlMs: number;

  constructor(now: () => number, ttlMs: number) {
    this.now = now;
    this.ttlMs = ttlMs;
  }

  issue(scope: ConfirmationScope): { token: string; expiresAt: number } {
    this.prune();
    const token = randomBytes(24).toString('base64url');
    const expiresAt = this.now() + this.ttlMs;
    this.entries.set(token, {
      scope: {
        projectId: scope.projectId,
        operation: scope.operation,
        binding: digest(scope.binding),
        fingerprint: scope.fingerprint,
      },
      expiresAt,
      consumed: false,
    });
    return { token, expiresAt };
  }

  /** Returns `'ok'` exactly once per valid token. */
  consume(token: string, scope: ConfirmationScope): 'ok' | ConfirmationFailureReason {
    const entry = this.entries.get(token);
    if (!entry) return 'invalid';
    if (entry.consumed) return 'used';
    entry.consumed = true;
    if (this.now() > entry.expiresAt) return 'expired';
    if (
      entry.scope.projectId !== scope.projectId ||
      entry.scope.operation !== scope.operation ||
      entry.scope.binding !== digest(scope.binding)
    ) {
      return 'invalid';
    }
    return entry.scope.fingerprint === scope.fingerprint ? 'ok' : 'stale';
  }

  private prune(): void {
    const now = this.now();
    for (const [token, entry] of this.entries) {
      // Keep consumed/expired entries for one more TTL so "used" can be told apart from "invalid".
      if (now > entry.expiresAt + this.ttlMs) this.entries.delete(token);
    }
    while (this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
