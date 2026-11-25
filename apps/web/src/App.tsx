import { useEffect, useState } from 'react';
import { App as AntdApp, Result } from 'antd';
import { AppShell } from './shell/AppShell';
import { routeForPath } from './shell/navigation';
import { DesignSystemGallery, EmptyState } from './design-system';

function usePathname(): string {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  useEffect(() => {
    const update = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  return pathname;
}

function isGalleryEnabled(): boolean {
  const viteEnvironment = (import.meta as ImportMeta & {
    env?: { DEV?: boolean; VITE_DS?: string };
  }).env;
  return Boolean(viteEnvironment?.DEV || viteEnvironment?.VITE_DS === '1');
}

export default function App() {
  const pathname = usePathname();
  const route = routeForPath(pathname);
  const gallery = pathname === '/_ds' && isGalleryEnabled();
  const notFound = route.key === 'not-found' || (pathname === '/_ds' && !gallery);

  return (
    <AntdApp>
      <AppShell
        pathname={pathname}
        title={gallery ? 'Design System' : route.label}
        description={gallery ? undefined : 'Developer Workspace Portal · nền tảng giao diện'}
        showPageHeader={!gallery}
      >
        {gallery ? (
          <DesignSystemGallery />
        ) : notFound ? (
          <Result
            status="404"
            title="Không tìm thấy trang"
            subTitle="Đường dẫn này không thuộc shell nền tảng."
            role="alert"
          />
        ) : (
          <EmptyState
            title={pathname === '/' ? 'Nền tảng giao diện đã sẵn sàng' : 'Màn hình chưa được triển khai'}
            description="T013 chỉ cung cấp shell điều hướng và design system. Màn hình tính năng sẽ được thêm trong các task tiếp theo."
          />
        )}
      </AppShell>
    </AntdApp>
  );
}
