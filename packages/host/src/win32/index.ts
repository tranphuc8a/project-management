import type { HostAdapter } from '../host';

export type WindowsHostAdapter = HostAdapter & { platform: 'win32' };
export * from './terminal';
