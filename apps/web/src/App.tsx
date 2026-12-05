import { lazy, Suspense, useEffect, useState } from 'react';
import { App as AntdApp, Result } from 'antd';
import { AppShell } from './shell/AppShell';
import { routeForPath } from './shell/navigation';
import { environmentsPage } from './screens/environments/environments-page';
import { executionsPage } from './screens/executions/executions-page';
import { filesPage } from './screens/files/files-page';
import { notificationsPage } from './screens/notifications/notifications-page';
import { overviewPage } from './screens/overview/overview-page';
import { portsPage } from './screens/ports/ports-page';
import { processesPage } from './screens/processes/processes-page';
import { projectsPage } from './screens/projects/ProjectsRoutes';
import { repositoriesPage } from './screens/repositories/repositories-page';
import { settingsPage } from './screens/settings/settings-page';
import { terminalsPage } from './screens/terminals/terminals-page';
import { workflowsPage } from './screens/workflows/workflows-page';
import { workspacesPage } from './screens/workspaces/workspaces-page';
import { ExecutionRegistryProvider } from './screens/projects/executions';
import { EmptyState, LoadingState } from './design-system/StatePanel';
import { useT } from './i18n';

const ProjectsRoutes = lazy(() =>
  import('./screens/projects/ProjectsRoutes').then((module) => ({
    default: module.ProjectsRoutes,
  })),
);

const ExecutionsRoutes = lazy(() =>
  import('./screens/executions/ExecutionsRoutes').then((module) => ({
    default: module.ExecutionsRoutes,
  })),
);

const ProcessesRoutes = lazy(() =>
  import('./screens/processes/ProcessesRoutes').then((module) => ({
    default: module.ProcessesRoutes,
  })),
);

const PortsRoutes = lazy(() =>
  import('./screens/ports/PortsRoutes').then((module) => ({
    default: module.PortsRoutes,
  })),
);

const EnvironmentsRoutes = lazy(() =>
  import('./screens/environments/EnvironmentsRoutes').then((module) => ({
    default: module.EnvironmentsRoutes,
  })),
);

const RepositoriesRoutes = lazy(() =>
  import('./screens/repositories/RepositoriesRoutes').then((module) => ({
    default: module.RepositoriesRoutes,
  })),
);

const WorkspacesRoutes = lazy(() =>
  import('./screens/workspaces/WorkspacesRoutes').then((module) => ({
    default: module.WorkspacesRoutes,
  })),
);

const WorkflowsRoutes = lazy(() =>
  import('./screens/workflows/WorkflowsRoutes').then((module) => ({
    default: module.WorkflowsRoutes,
  })),
);

const TerminalsRoutes = lazy(() =>
  import('./screens/terminals/TerminalsRoutes').then((module) => ({
    default: module.TerminalsRoutes,
  })),
);

const OverviewScreen = lazy(() =>
  import('./screens/overview/OverviewScreen').then((module) => ({
    default: module.OverviewScreen,
  })),
);

const NotificationsScreen = lazy(() =>
  import('./screens/notifications/NotificationsScreen').then((module) => ({
    default: module.NotificationsScreen,
  })),
);

const FilesRoutes = lazy(() =>
  import('./screens/files/FilesRoutes').then((module) => ({
    default: module.FilesRoutes,
  })),
);

const SettingsRoutes = lazy(() =>
  import('./screens/settings/SettingsRoutes').then((module) => ({
    default: module.SettingsRoutes,
  })),
);

const DesignSystemGallery = lazy(() =>
  import('./design-system/DesignSystemGallery').then((module) => ({
    default: module.DesignSystemGallery,
  })),
);

const AdvancedHarness = lazy(() =>
  import('./screens/repositories/advanced/AdvancedHarness').then((module) => ({
    default: module.AdvancedHarness,
  })),
);

function useLocation(): { pathname: string; search: string } {
  const [href, setHref] = useState(() => window.location.pathname + window.location.search);
  useEffect(() => {
    const update = () => setHref(window.location.pathname + window.location.search);
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  const queryStart = href.indexOf('?');
  return queryStart === -1
    ? { pathname: href, search: '' }
    : { pathname: href.slice(0, queryStart), search: href.slice(queryStart) };
}

function isGalleryEnabled(): boolean {
  const viteEnvironment = (
    import.meta as ImportMeta & {
      env?: { DEV?: boolean; VITE_DS?: string };
    }
  ).env;
  return Boolean(viteEnvironment?.DEV || viteEnvironment?.VITE_DS === '1');
}

export default function App() {
  // Subscribes App to the language so page titles (read through `translate`) refresh.
  const { t } = useT();
  const { pathname, search } = useLocation();
  const route = routeForPath(pathname);
  const gallery = pathname === '/_ds' && isGalleryEnabled();
  // Dev/e2e harness of the advanced Git tabs (`/_git-advanced?repo=ID`), gated like the gallery.
  const gitHarness = pathname === '/_git-advanced' && isGalleryEnabled();
  const notFound =
    route.key === 'not-found' ||
    (pathname === '/_ds' && !gallery) ||
    (pathname === '/_git-advanced' && !gitHarness);
  const projects = route.key === 'projects' && !notFound ? projectsPage(pathname) : null;
  const executions = route.key === 'executions' && !notFound ? executionsPage(pathname) : null;
  const terminals = route.key === 'terminals' && !notFound ? terminalsPage() : null;
  const processes = route.key === 'processes' && !notFound ? processesPage() : null;
  const ports = route.key === 'ports' && !notFound ? portsPage() : null;
  const environments = route.key === 'environments' && !notFound ? environmentsPage() : null;
  const repositories =
    route.key === 'repositories' && !notFound ? repositoriesPage(pathname) : null;
  const workspaces = route.key === 'workspaces' && !notFound ? workspacesPage(pathname) : null;
  const workflows = route.key === 'workflows' && !notFound ? workflowsPage(pathname) : null;
  const overview = route.key === 'overview' && !notFound ? overviewPage() : null;
  const notifications = route.key === 'notifications' && !notFound ? notificationsPage() : null;
  const files = route.key === 'files' && !notFound ? filesPage() : null;
  const settings = route.key === 'settings' && !notFound ? settingsPage(pathname) : null;
  const page =
    overview ??
    notifications ??
    files ??
    settings ??
    projects ??
    executions ??
    terminals ??
    processes ??
    ports ??
    environments ??
    repositories ??
    workspaces ??
    workflows;

  return (
    <AntdApp>
      <ExecutionRegistryProvider>
        <AppShell
          pathname={pathname}
          title={
            gallery
              ? t('nav.designSystem')
              : gitHarness
                ? t('page.gitAdvanced.title')
                : (page?.title ?? route.label)
          }
          description={
            gallery || gitHarness ? undefined : (page?.description ?? t('page.default.description'))
          }
          kind={route.kind}
          showPageBar={!gallery && !gitHarness}
        >
          {gallery ? (
            <Suspense fallback={<LoadingState label={t('app.loading.designSystem')} />}>
              <DesignSystemGallery />
            </Suspense>
          ) : gitHarness ? (
            <Suspense fallback={<LoadingState label={t('app.loading.gitAdvanced')} />}>
              <AdvancedHarness search={search} />
            </Suspense>
          ) : notFound ? (
            <Result
              status="404"
              title={t('app.notFound.title')}
              subTitle={t('app.notFound.description')}
              role="alert"
            />
          ) : projects ? (
            <Suspense
              fallback={
                <LoadingState label={t('app.loading.screen', { name: t('nav.projects') })} />
              }
            >
              <ProjectsRoutes pathname={pathname} search={search} />
            </Suspense>
          ) : executions ? (
            <Suspense
              fallback={
                <LoadingState label={t('app.loading.screen', { name: t('nav.executions') })} />
              }
            >
              <ExecutionsRoutes pathname={pathname} search={search} />
            </Suspense>
          ) : terminals ? (
            <Suspense
              fallback={
                <LoadingState label={t('app.loading.screen', { name: t('nav.terminals') })} />
              }
            >
              <TerminalsRoutes pathname={pathname} />
            </Suspense>
          ) : processes ? (
            <Suspense
              fallback={
                <LoadingState label={t('app.loading.screen', { name: t('nav.processes') })} />
              }
            >
              <ProcessesRoutes search={search} />
            </Suspense>
          ) : ports ? (
            <Suspense
              fallback={<LoadingState label={t('app.loading.screen', { name: t('nav.ports') })} />}
            >
              <PortsRoutes />
            </Suspense>
          ) : environments ? (
            <Suspense
              fallback={
                <LoadingState label={t('app.loading.screen', { name: t('nav.environments') })} />
              }
            >
              <EnvironmentsRoutes />
            </Suspense>
          ) : repositories ? (
            <Suspense
              fallback={
                <LoadingState label={t('app.loading.screen', { name: t('nav.repositories') })} />
              }
            >
              <RepositoriesRoutes pathname={pathname} search={search} />
            </Suspense>
          ) : workspaces ? (
            <Suspense
              fallback={
                <LoadingState label={t('app.loading.screen', { name: t('nav.workspaces') })} />
              }
            >
              <WorkspacesRoutes pathname={pathname} />
            </Suspense>
          ) : workflows ? (
            <Suspense
              fallback={
                <LoadingState label={t('app.loading.screen', { name: t('nav.workflows') })} />
              }
            >
              <WorkflowsRoutes pathname={pathname} />
            </Suspense>
          ) : overview ? (
            <Suspense fallback={<LoadingState label={t('app.loading.overview')} />}>
              <OverviewScreen />
            </Suspense>
          ) : notifications ? (
            <Suspense fallback={<LoadingState label={t('app.loading.notifications')} />}>
              <NotificationsScreen />
            </Suspense>
          ) : files ? (
            <Suspense
              fallback={<LoadingState label={t('app.loading.screen', { name: t('nav.files') })} />}
            >
              <FilesRoutes search={search} />
            </Suspense>
          ) : settings ? (
            <Suspense fallback={<LoadingState label={t('app.loading.settings')} />}>
              <SettingsRoutes pathname={pathname} />
            </Suspense>
          ) : (
            <EmptyState
              title={pathname === '/' ? t('app.placeholder.ready') : t('app.placeholder.missing')}
              description={t('app.placeholder.description')}
            />
          )}
        </AppShell>
      </ExecutionRegistryProvider>
    </AntdApp>
  );
}
