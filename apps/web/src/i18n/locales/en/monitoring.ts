import type { Dictionary } from '../../types';
import type { monitoring as viMonitoring } from '../vi/monitoring';

export const monitoring: Dictionary<typeof viMonitoring> = {
  'process.status.managed': 'Managed',
  'process.status.orphan': 'Orphan',
  'process.status.lost': 'Lost',
  'process.status.unmanaged': 'Unmanaged',
  'process.status.managed.description':
    'Started by the portal and currently controlled by the portal.',
  'process.status.orphan.description':
    'Started by the portal and still alive, but no portal execution controls it any more.',
  'process.status.lost.description':
    'The portal once recorded this process as running, but it has exited or its pid was reused.',
  'process.status.unmanaged.description':
    'Not managed by the portal. Stopping it may lose data of another program.',
  'port.owner.managed': 'Managed',
  'port.owner.unmanaged': 'Unmanaged',
  'port.owner.unknown': 'Unknown access',
  'port.owner.managed.description': 'Started and managed by the portal.',
  'port.owner.unmanaged.description': 'Not managed by the portal.',
  'port.owner.unknown.description': 'The backend lacks permission to read the owner of this port.',
};
