import type { ExecutionDto } from '@dwp/contracts';
import { isActiveState } from './execution-state';

/**
 * Pure rules of the interactive ("Run in Terminal") execution view (docs/design/14 §2.3, §5.4):
 * which keys the key bar sends, when a paste needs confirming, and which banner explains why
 * typing is not possible. No DOM, no React: unit-tested.
 */

/** What the key bar needs from an execution. `tty` missing counts as a pipe execution. */
export type TtyInfo = Pick<ExecutionDto, 'state'> & {
  tty?: boolean | undefined;
  signal?: string | null | undefined;
};

export type TtyKeyId =
  | 'ctrlC'
  | 'ctrlD'
  | 'ctrlL'
  | 'ctrlZ'
  | 'enter'
  | 'tab'
  | 'esc'
  | 'up'
  | 'down'
  | 'left'
  | 'right';

export type TtyKey = { id: TtyKeyId; data: string };

/** The bytes a terminal sends for each key (Ctrl+C = ETX so the program receives SIGINT). */
export const TTY_KEYS: readonly TtyKey[] = [
  { id: 'ctrlC', data: '\u0003' },
  { id: 'ctrlD', data: '\u0004' },
  { id: 'ctrlL', data: '\u000c' },
  { id: 'ctrlZ', data: '\u001a' },
  { id: 'enter', data: '\r' },
  { id: 'tab', data: '\t' },
  { id: 'esc', data: '\u001b' },
  { id: 'up', data: '\u001b[A' },
  { id: 'down', data: '\u001b[B' },
  { id: 'right', data: '\u001b[C' },
  { id: 'left', data: '\u001b[D' },
];

/** A paste with a line break (it would run something), or longer than this, asks first. */
export const PASTE_CONFIRM_CHARS = 1024;

export function lineCount(text: string): number {
  return text === '' ? 0 : text.split(/\r\n|\r|\n/).length;
}

/** A multi-line or large paste could run commands the user did not mean to run. */
export function needsPasteConfirm(text: string): boolean {
  return text.length > PASTE_CONFIRM_CHARS || /[\r\n]/.test(text);
}

/** Pasted text shortened for the confirmation dialog. */
export function pastePreview(text: string, max = 600): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export type TtyBanner = 'pipe' | 'ended' | 'lost' | 'windows';

export type TtyBannerInput = {
  info: TtyInfo | undefined;
  /** The browser runs on Windows (a hint that ConPTY is in use: the server runs on the same PC). */
  windows?: boolean;
};

/** Whether the execution still takes keystrokes (a `tty` execution in the `running` state). */
export function canType(info: TtyInfo | undefined): boolean {
  return info?.tty === true && info.state === 'running';
}

/**
 * The notices above the terminal, most important first. `lost` = the backend restarted while the
 * run was in a pseudo-terminal (it cannot be re-attached): the server ends it as `INTERRUPTED`.
 */
export function ttyBanners(input: TtyBannerInput): TtyBanner[] {
  const { info } = input;
  if (!info) return [];
  const banners: TtyBanner[] = [];
  if (info.tty !== true) {
    if (isActiveState(info.state)) banners.push('pipe');
    return banners;
  }
  if (info.state === 'failed' && info.signal === 'INTERRUPTED') banners.push('lost');
  else if (!isActiveState(info.state)) banners.push('ended');
  if (input.windows) banners.push('windows');
  return banners;
}

/** Windows hint for the "experimental" notice; the portal is local, so the browser OS is the server OS. */
export function isWindowsClient(userAgent: string | undefined): boolean {
  return userAgent !== undefined && /windows/i.test(userAgent);
}
