import type { Dictionary } from '../../types';
import type { apiText as viApiText } from '../vi/api';

export const apiText: Dictionary<typeof viApiText> = {
  'api.sessionFailed': 'Could not create the local session.',
  'api.requestFailed': 'The request failed (HTTP {status}).',
  'api.conn.connecting': 'Connecting',
  'api.conn.live': 'Running',
  'api.conn.reconnecting': 'Reconnecting',
  'api.conn.exited': 'Exited',
  'api.conn.closed': 'Closed',
  'api.conn.lost': 'Could not be recovered',
  'api.sock.rateLimited':
    'Keys were sent too fast and part of them was dropped. Paste less or wait a moment.',
  'api.sock.notRunning': 'The session has ended, so it no longer accepts keys or resizing.',
  'api.sock.notFound': 'This session is no longer on the server.',
  'api.sock.notSubscribed':
    'Not attached to the session yet, so the action was not sent. Reconnecting.',
  'api.sock.invalid': 'The server rejected the data just sent.',
  'api.sock.tooMany': 'Too many terminals are being watched at once (at most 32 per connection).',
  'api.sock.other': 'The server reported a terminal error.',
  'api.input.overflow': 'The pasted text was too large and was not sent.',
  'api.input.lost':
    'The connection was lost while sending: keys not yet sent were dropped so they do not run later.',
  'api.input.connecting': 'Still connecting, so the keys were not sent.',
  'api.input.ended': 'The session has ended, so it does not accept keys.',
};
