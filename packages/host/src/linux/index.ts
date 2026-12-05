import type { HostAdapter } from '../host';

export type LinuxHostAdapter = HostAdapter & { platform: 'linux' };
export * from './terminal';
