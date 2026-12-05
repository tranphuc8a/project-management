import type { ReactNode } from 'react';

export type KeyHintProps = {
  keys: string[] | 'mod+k';
  className?: string;
};

function isApplePlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
}

export function KeyHint({ keys, className }: KeyHintProps) {
  const normalized = keys === 'mod+k' ? [isApplePlatform() ? '⌘' : 'Ctrl', 'K'] : keys;

  return (
    <span className={['dwp-key-hint', className].filter(Boolean).join(' ')}>
      {normalized.map((key, index) => (
        <kbd key={`${key}-${index}`}>{key}</kbd>
      ))}
    </span>
  );
}

export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="dwp-visually-hidden">{children}</span>;
}
