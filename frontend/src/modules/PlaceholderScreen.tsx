import type { ModulePlaceholder } from "./manifest";

export function PlaceholderScreen({ module }: { module: ModulePlaceholder }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
      <p className="text-lg font-semibold text-text">{module.label}</p>
      <p className="max-w-sm text-sm text-text-muted">
        Not yet implemented. This module is scheduled for a later implementation phase.
      </p>
    </div>
  );
}
