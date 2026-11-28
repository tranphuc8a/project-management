import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from './design-system/render-helpers';

// Shared set-up of the LR-4d field-registry tests: mounting a table or four densities is slow on a
// loaded machine, and jsdom has no `matchMedia`.
export function setUpRegistryTests() {
  vi.setConfig({ testTimeout: 30_000 });
  const computedStyle = window.getComputedStyle.bind(window);
  beforeEach(() => {
    window.getComputedStyle = ((element: Element) =>
      computedStyle(element)) as typeof window.getComputedStyle;
    window.localStorage.clear();
    window.matchMedia ??= ((media: string) => ({
      matches: false,
      media,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      onchange: null,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    cleanup();
    window.getComputedStyle = computedStyle;
  });
}

/** `data-field` ids drawn inside `scope`, one entry per field that has content. */
export const fieldIds = (scope: ParentNode): string[] =>
  [...scope.querySelectorAll('[data-field]')].map((node) => node.getAttribute('data-field') ?? '');

/** Union of the fields drawn for every `li` of a list (a field with no value is not drawn). */
export const fieldUnion = (container: ParentNode): string[] => [
  ...new Set([...container.querySelectorAll('li')].flatMap((item) => fieldIds(item))),
];
