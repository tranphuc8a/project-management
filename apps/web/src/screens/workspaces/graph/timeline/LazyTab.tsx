import {
  Component,
  Suspense,
  lazy,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { ErrorState, LoadingState } from '../../../../design-system';
import { useT } from '../../../../i18n';

// The Timeline and Compare tabs load when they are first opened, so the screen's chunk (and the
// main bundle) does not carry the Gantt code. A failed load shows a retry instead of a blank tab.

export const loadTimeline = () => import('./WorkspaceTimelineTab');
export const loadCompare = () => import('../compare/WorkspaceCompareTab');

class LoadBoundary extends Component<
  { fallback: (retry: () => void) => ReactNode; onRetry: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback(() => {
      this.setState({ failed: false });
      this.props.onRetry();
    });
  }
}

export function LazyTab<P extends object>({
  load,
  props,
}: {
  load: () => Promise<{ default: ComponentType<P> }>;
  props: P;
}) {
  const { t } = useT();
  const [attempt, setAttempt] = useState(0);
  // A new `lazy` per attempt so a retry imports again instead of reusing the rejected promise.
  const Tab = useMemo(() => lazy(load), [attempt]);
  return (
    <LoadBoundary
      onRetry={() => setAttempt((value) => value + 1)}
      fallback={(retry) => (
        <ErrorState
          title={t('wsdag.canvas.loadError')}
          description={t('wsdag.canvas.loadErrorHint')}
          onRetry={retry}
        />
      )}
    >
      <Suspense fallback={<LoadingState label={t('wsdag.canvas.loading')} />}>
        <Tab {...props} />
      </Suspense>
    </LoadBoundary>
  );
}
