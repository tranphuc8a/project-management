import { lazy, Suspense, useEffect, useState } from 'react';
import { App as AntdApp, Result } from 'antd';
import { AppShell } from './shell/AppShell';
import { routeForPath } from './shell/navigation';
import { executionsPage } from './screens/executions/ExecutionsRoutes';
import { projectsPage } from './screens/projects/ProjectsRoutes';
import { ExecutionRegistryProvider } from './screens/projects/executions';
import { EmptyState, LoadingState } from './design-system/StatePanel';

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

const DesignSystemGallery = lazy(() =>
  import('./design-system/DesignSystemGallery').then((module) => ({
    default: module.DesignSystemGallery,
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
  const { pathname, search } = useLocation();
  const route = routeForPath(pathname);
  const gallery = pathname === '/_ds' && isGalleryEnabled();
  const notFound = route.key === 'not-found' || (pathname === '/_ds' && !gallery);
  const projects = route.key === 'projects' && !notFound ? projectsPage(pathname) : null;
  const executions = route.key === 'executions' && !notFound ? executionsPage(pathname) : null;

  return (
    <AntdApp>
      <ExecutionRegistryProvider>
        <AppShell
          pathname={pathname}
          title={gallery ? 'Design System' : (projects?.title ?? executions?.title ?? route.label)}
          description={
            gallery
              ? undefined
              : (projects?.description ??
                executions?.description ??
                'Developer Workspace Portal · nền tảng giao diện')
          }
          showPageHeader={!gallery}
        >
          {gallery ? (
            <Suspense fallback={<LoadingState label="Đang tải design system" />}>
              <DesignSystemGallery />
            </Suspense>
          ) : notFound ? (
            <Result
              status="404"
              title="Không tìm thấy trang"
              subTitle="Đường dẫn này không thuộc shell nền tảng."
              role="alert"
            />
          ) : projects ? (
            <Suspense fallback={<LoadingState label="Đang tải màn hình Projects" />}>
              <ProjectsRoutes pathname={pathname} search={search} />
            </Suspense>
          ) : executions ? (
            <Suspense fallback={<LoadingState label="Đang tải màn hình Executions" />}>
              <ExecutionsRoutes pathname={pathname} />
            </Suspense>
          ) : (
            <EmptyState
              title={
                pathname === '/'
                  ? 'Nền tảng giao diện đã sẵn sàng'
                  : 'Màn hình chưa được triển khai'
              }
              description="T013 chỉ cung cấp shell điều hướng và design system. Màn hình tính năng sẽ được thêm trong các task tiếp theo."
            />
          )}
        </AppShell>
      </ExecutionRegistryProvider>
    </AntdApp>
  );
}
