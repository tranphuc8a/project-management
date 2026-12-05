/**
 * Rate limits shared by every realtime channel that accepts keystrokes (terminals and `tty`
 * executions), so both stay equally hard to flood.
 */

/** Input/resize messages: burst, then sustained rate per second. */
export const MESSAGE_BURST = 400;
export const MESSAGES_PER_SECOND = 200;
/** Characters of input: burst, then sustained rate per second. */
export const INPUT_CHARS_BURST = 1024 * 1024;
export const INPUT_CHARS_PER_SECOND = 1024 * 1024;
/** This many refused messages in a row close the socket (a flooding or broken client). */
export const MAX_LIMITED_STREAK = 50;

export class TokenBucket {
  private tokens: number;
  private updatedAt: number;
  private readonly capacity: number;
  private readonly perSecond: number;

  constructor(capacity: number, perSecond: number, now: number) {
    this.capacity = capacity;
    this.perSecond = perSecond;
    this.tokens = capacity;
    this.updatedAt = now;
  }

  /** Takes `cost` tokens when available; refuses (taking nothing) otherwise. */
  take(cost: number, now: number): boolean {
    const elapsed = Math.max(0, now - this.updatedAt);
    this.updatedAt = now;
    this.tokens = Math.min(this.capacity, this.tokens + (elapsed / 1000) * this.perSecond);
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }
}

export type InputVerdict = 'allowed' | 'limited' | 'close';

/**
 * One socket's input budget: a message bucket plus a character bucket. `close` means the client
 * kept sending refused messages (`MAX_LIMITED_STREAK` in a row) and the socket should be closed.
 */
export class InputRateLimiter {
  private readonly messages: TokenBucket;
  private readonly inputChars: TokenBucket;
  private limitedStreak = 0;
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
    this.messages = new TokenBucket(MESSAGE_BURST, MESSAGES_PER_SECOND, now());
    this.inputChars = new TokenBucket(INPUT_CHARS_BURST, INPUT_CHARS_PER_SECOND, now());
  }

  /** Charges one message of `chars` characters (0 for a resize). */
  check(chars: number): InputVerdict {
    const now = this.now();
    if (this.messages.take(1, now) && (chars === 0 || this.inputChars.take(chars, now))) {
      this.limitedStreak = 0;
      return 'allowed';
    }
    this.limitedStreak += 1;
    return this.limitedStreak >= MAX_LIMITED_STREAK ? 'close' : 'limited';
  }
}
