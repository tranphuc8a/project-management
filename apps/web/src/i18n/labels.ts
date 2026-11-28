import { translateDynamic } from './translate';
import type { MessageKey } from './types';

/**
 * A `Record<K, string>` whose values are translated when read. It keeps the `labels[state]`
 * call shape of the old hard-coded tables, so models stay plain TypeScript and the text follows
 * the language in effect at the moment of use.
 */
export function labelTable<K extends string>(keys: Record<K, MessageKey>): Record<K, string> {
  const table = {} as Record<K, string>;
  for (const name of Object.keys(keys) as K[]) {
    Object.defineProperty(table, name, {
      enumerable: true,
      get: () => translateDynamic(keys[name]),
    });
  }
  return table;
}
