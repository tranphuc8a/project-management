import { WorkspaceDetailScreen } from './WorkspaceDetailScreen';
import { WorkspacesScreen } from './WorkspacesScreen';

/** Maps /workspaces and /workspaces/:id onto their screens. */
export function WorkspacesRoutes({ pathname }: { pathname: string }) {
  const id = pathname.slice('/workspaces/'.length).split('/')[0] ?? '';
  if (pathname === '/workspaces' || id === '') return <WorkspacesScreen />;
  return <WorkspaceDetailScreen key={id} workspaceId={decodeURIComponent(id)} />;
}
