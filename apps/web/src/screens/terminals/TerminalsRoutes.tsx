import { TerminalsScreen } from './TerminalsScreen';
import { terminalIdFromPath } from './terminal-model';

/** Maps /terminals and /terminals/:id (the id selects the session shown in the focused pane). */
export function TerminalsRoutes({ pathname }: { pathname: string }) {
  return <TerminalsScreen initialId={terminalIdFromPath(pathname)} />;
}
