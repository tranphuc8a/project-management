import type { Dictionary } from '../../types';
import type { trunc as viTrunc } from '../vi/trunc';

export const trunc: Dictionary<typeof viTrunc> = {
  'trunc.copy': 'Copy',
  'trunc.copied': 'Copied',
  'trunc.copyFailed': 'Could not copy',
  'trunc.copyAria': 'Copy the whole text',
  'trunc.hint': 'Ctrl+C to copy',
  'trunc.clipped': 'Showing {shown} of {total} characters; copy to get all of it.',
};
