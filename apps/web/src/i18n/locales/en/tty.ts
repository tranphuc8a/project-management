import type { Dictionary } from '../../types';
import type { tty as viTty } from '../vi/tty';

// Interactive "Run in Terminal" (FB-C7, docs/design/14-project-terminal-output.md §2.3, §5.4).
export const tty: Dictionary<typeof viTty> = {
  // --- run / rerun option ---
  'tty.run.option': 'Run in Terminal',
  'tty.run.hint':
    'Runs the action in a pseudo-terminal: colours, prompts and keystrokes. The execution does not survive a backend restart.',
  'tty.run.windows': 'On Windows this is experimental (ConPTY).',
  'tty.run.unavailable': 'The server has Run in Terminal switched off.',
  'tty.rerun.label': 'Rerun in Terminal',
  'tty.rerun.note':
    'Starts this action again in a pseudo-terminal so you can type; the current execution is unchanged.',
  'tty.rerun.failed': 'Could not rerun in Terminal',
  // --- terminal frame ---
  'tty.region': 'Interactive terminal',
  'tty.hint':
    'Interactive terminal. While input is off, Tab and Esc leave the frame. While input is on, typed keys go to the program; press Esc twice or Ctrl+Shift+M to leave the terminal, Ctrl+Shift+C copies the selection. Use Text mode to read with a screen reader.',
  'tty.input.toggle': 'Allow input',
  'tty.input.on': 'Input is on: keys typed in the terminal are sent to the program.',
  'tty.input.off': 'Input is off: keys are not sent to the program.',
  'tty.input.announceOn': 'Input to the terminal is on',
  'tty.input.announceOff': 'Input to the terminal is off',
  'tty.keys.label': 'Quick keys',
  'tty.keys.disabled': 'Turn on "Allow input" to use these keys.',
  'tty.key.ctrlC': 'Ctrl+C',
  'tty.key.ctrlC.aria': 'Send Ctrl+C (interrupt the program)',
  'tty.key.ctrlD': 'Ctrl+D',
  'tty.key.ctrlD.aria': 'Send Ctrl+D (end of input)',
  'tty.key.ctrlL': 'Ctrl+L',
  'tty.key.ctrlL.aria': 'Send Ctrl+L (redraw the screen)',
  'tty.key.ctrlZ': 'Ctrl+Z',
  'tty.key.ctrlZ.aria': 'Send Ctrl+Z (suspend the program)',
  'tty.key.enter': 'Enter',
  'tty.key.enter.aria': 'Send the Enter key',
  'tty.key.tab': 'Tab',
  'tty.key.tab.aria': 'Send the Tab key',
  'tty.key.esc': 'Esc',
  'tty.key.esc.aria': 'Send the Esc key',
  'tty.key.up': 'Up',
  'tty.key.up.aria': 'Send the up arrow key',
  'tty.key.down': 'Down',
  'tty.key.down.aria': 'Send the down arrow key',
  'tty.key.left': 'Left',
  'tty.key.left.aria': 'Send the left arrow key',
  'tty.key.right': 'Right',
  'tty.key.right.aria': 'Send the right arrow key',
  'tty.leave': 'Leave terminal',
  'tty.leave.aria': 'Leave terminal to use Tab on the page (Esc twice or Ctrl+Shift+M)',
  // --- multi-line paste ---
  'tty.paste.title': 'Paste several lines into the terminal?',
  'tty.paste.body':
    'The paste has {lines} lines and {chars} characters. It is sent as is to the running program and may run commands at once.',
  'tty.paste.preview': 'Pasted content',
  'tty.paste.ok': 'Paste and send',
  'tty.paste.cancel': 'Cancel',
  // --- banners ---
  'tty.banner.pipe':
    'This execution runs over pipes, so it is not interactive. To type, run the action again in Terminal.',
  'tty.banner.ended': 'The execution has ended, so it no longer takes keys.',
  'tty.banner.lost':
    'The execution that ran in Terminal was interrupted when the backend restarted (INTERRUPTED) and cannot be re-attached. Run it again.',
  'tty.banner.windows':
    'Run in Terminal on Windows is experimental (ConPTY): rendering or keys may differ from Linux.',
  'tty.text.note':
    'This execution ran in Terminal, so its output is a single channel (stdout only). TUI programs (vim, top) are unreadable in Text mode; switch to Terminal.',
};
