import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Minimal DOM test helpers (no testing-library in the repo): mount into document.body inside act().

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export type Mounted = { container: HTMLElement; root: Root; unmount: () => void };

const mounted = new Set<Mounted>();

export function mount(element: ReactElement): Mounted {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  const handle: Mounted = {
    container,
    root,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
      mounted.delete(handle);
    },
  };
  mounted.add(handle);
  return handle;
}

export function cleanup() {
  for (const handle of [...mounted]) handle.unmount();
}

export function click(element: Element) {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

export function keydown(element: Element, key: string, init: KeyboardEventInit = {}) {
  act(() => {
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
}

type ObserverCallback = (
  entries: Array<{ contentRect: { width: number; height: number } }>,
) => void;

/** jsdom has no ResizeObserver: a controllable stand-in that records what is observed. */
export function installResizeObserver() {
  const observers = new Set<{ callback: ObserverCallback; targets: Set<Element> }>();
  class FakeResizeObserver {
    private readonly entry: { callback: ObserverCallback; targets: Set<Element> };
    constructor(callback: ObserverCallback) {
      this.entry = { callback, targets: new Set() };
      observers.add(this.entry);
    }
    observe(target: Element) {
      this.entry.targets.add(target);
    }
    unobserve(target: Element) {
      this.entry.targets.delete(target);
    }
    disconnect() {
      this.entry.targets.clear();
      observers.delete(this.entry);
    }
  }
  const previous = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  return {
    resize(width: number, height: number) {
      act(() => {
        for (const observer of observers) {
          observer.callback([{ contentRect: { width, height } }]);
        }
      });
    },
    restore() {
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = previous;
    },
  };
}

/** Makes every element report this size from getBoundingClientRect / clientHeight. */
export function stubLayoutSize(width: number, height: number) {
  const rect = vi_rect(width, height);
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () => rect;
  const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight');
  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get: () => height,
  });
  return () => {
    Element.prototype.getBoundingClientRect = original;
    if (clientHeight) Object.defineProperty(Element.prototype, 'clientHeight', clientHeight);
    else delete (Element.prototype as { clientHeight?: number }).clientHeight;
  };
}

function vi_rect(width: number, height: number): DOMRect {
  return {
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  };
}
