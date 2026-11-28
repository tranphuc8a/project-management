import type { Dictionary } from '../../types';
import type { errors as viErrors } from '../vi/errors';

export const errors: Dictionary<typeof viErrors> = {
  'errors.generic.title': 'Action failed',
  'errors.unknown': 'Unknown cause.',
  'errors.serverContent': 'Message from the server: {message}',
  'errors.requestId': 'Request ID: {id}',
};
