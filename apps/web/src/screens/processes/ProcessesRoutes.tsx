import { pidFromSearch } from './processes-page';
import { ProcessesScreen } from './ProcessesScreen';

/** Maps /processes (optionally `?pid=N`, which opens that process's detail) onto its screen. */
export function ProcessesRoutes({ search }: { search: string }) {
  const pid = pidFromSearch(search);
  // A new deep link remounts the screen so its detail opens even when already on /processes.
  return <ProcessesScreen key={pid ?? 'list'} initialPid={pid} />;
}
