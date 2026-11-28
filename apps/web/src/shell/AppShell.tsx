import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  BulbOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  MoonOutlined,
  SearchOutlined,
  SunOutlined,
} from '@ant-design/icons';
import {
  Button,
  Drawer,
  Dropdown,
  Layout,
  Menu,
  Tabs,
  Tooltip,
  Typography,
  type MenuProps,
} from 'antd';
import {
  CommandPalette,
  ConnectionIndicator,
  KeyHint,
  PageHeader,
  useDwpTheme,
  type PaletteCommand,
} from '../design-system';
import { NotificationBell } from '../screens/notifications/NotificationBell';
import { navigationKeyForPath, navigationRoutes, navigateTo } from './navigation';
import './shell.css';

const { Header, Sider, Content, Footer } = Layout;

type AppShellProps = {
  pathname: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  showPageHeader?: boolean;
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"], .xterm'),
  );
}

function useResponsiveShell() {
  const [width, setWidth] = useState(() =>
    typeof window === 'undefined' ? 1280 : window.innerWidth,
  );
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return {
    mobile: width <= 768,
    narrow: width <= 1024,
  };
}

function buildMenuItems(routes: typeof navigationRoutes): NonNullable<MenuProps['items']> {
  const items: NonNullable<MenuProps['items']> = [];
  routes.forEach((route, index) => {
    if (index === 1 || index === 5) items.push({ type: 'divider' });
    items.push({
      key: route.key,
      icon: route.icon,
      label: route.label,
      title: route.label,
    });
  });
  return items;
}

export function AppShell({
  pathname,
  title,
  description,
  children,
  showPageHeader = true,
}: AppShellProps) {
  const { mobile, narrow } = useResponsiveShell();
  const { preference, setPreference, density, setDensity } = useDwpTheme();
  const [collapsed, setCollapsed] = useState(narrow);
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [bottomPanelOpen, setBottomPanelOpen] = useState(false);
  const [bottomPanelTab, setBottomPanelTab] = useState('terminals');
  const selectedKey = navigationKeyForPath(pathname);

  useEffect(() => {
    if (narrow) setCollapsed(true);
    else setCollapsed(false);
  }, [narrow]);

  const selectRoute = useCallback((key: string) => {
    const route = navigationRoutes.find((item) => item.key === key);
    if (!route) return;
    navigateTo(route.path);
    setMobileNavigationOpen(false);
  }, []);

  const commands = useMemo<PaletteCommand[]>(
    () => [
      ...navigationRoutes.map((route) => ({
        id: `go-${route.key}`,
        title: `Mở ${route.label}`,
        description: route.path,
        keywords: [route.key, route.path, 'điều hướng'],
        ...(route.shortcut ? { shortcut: ['G', route.shortcut.toUpperCase()] } : {}),
        run: () => navigateTo(route.path),
      })),
      {
        id: 'toggle-sidebar',
        title: collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng',
        keywords: ['sidebar', 'menu'],
        shortcut: ['Ctrl', 'B'],
        run: () => setCollapsed((value) => !value),
      },
      {
        id: 'toggle-bottom-panel',
        title: bottomPanelOpen ? 'Ẩn bảng dưới' : 'Hiện bảng dưới',
        keywords: ['terminal', 'output', 'panel'],
        shortcut: ['Ctrl', '`'],
        run: () => setBottomPanelOpen((value) => !value),
      },
    ],
    [bottomPanelOpen, collapsed],
  );

  useEffect(() => {
    let chordTimer: number | undefined;
    let waitingForRouteKey = false;
    const handleKeyDown = (event: KeyboardEvent) => {
      const editable = isEditableTarget(event.target);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        if (mobile) setMobileNavigationOpen((value) => !value);
        else setCollapsed((value) => !value);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.code === 'Backquote') {
        event.preventDefault();
        setBottomPanelOpen((value) => !value);
        return;
      }
      if (event.key === 'Escape') {
        if (paletteOpen) setPaletteOpen(false);
        else if (mobileNavigationOpen) setMobileNavigationOpen(false);
        return;
      }
      if (editable || event.altKey || event.ctrlKey || event.metaKey) return;
      if (waitingForRouteKey) {
        waitingForRouteKey = false;
        if (chordTimer) window.clearTimeout(chordTimer);
        const route = navigationRoutes.find((item) => item.shortcut === event.key.toLowerCase());
        if (route) selectRoute(route.key);
        return;
      }
      if (event.key.toLowerCase() === 'g') {
        waitingForRouteKey = true;
        chordTimer = window.setTimeout(() => {
          waitingForRouteKey = false;
        }, 900);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (chordTimer) window.clearTimeout(chordTimer);
    };
  }, [mobile, mobileNavigationOpen, paletteOpen, selectRoute]);

  const primaryRoutes = navigationRoutes.filter((route) => route.key !== 'settings');
  const menuItems = useMemo(() => buildMenuItems(primaryRoutes), []);
  const settingsMenuItems: NonNullable<MenuProps['items']> = [
    {
      key: 'settings',
      icon: navigationRoutes.find((route) => route.key === 'settings')?.icon,
      label: 'Settings',
      title: 'Settings',
    },
  ];
  const panelTabs = [
    { key: 'terminals', label: 'Terminals' },
    { key: 'output', label: 'Output' },
    { key: 'executions', label: 'Executions' },
    { key: 'tasks', label: 'Tasks' },
  ];

  const themeMenuItems = [
    { key: 'theme:system', label: `Theo hệ thống${preference === 'system' ? ' ✓' : ''}` },
    { key: 'theme:dark', label: `Giao diện tối${preference === 'dark' ? ' ✓' : ''}` },
    { key: 'theme:light', label: `Giao diện sáng${preference === 'light' ? ' ✓' : ''}` },
    { type: 'divider' as const },
    { key: 'density:compact', label: `Mật độ gọn${density === 'compact' ? ' ✓' : ''}` },
    { key: 'density:comfortable', label: `Mật độ thoáng${density === 'comfortable' ? ' ✓' : ''}` },
  ];

  const onThemeMenuClick: MenuProps['onClick'] = ({ key }) => {
    if (key.startsWith('theme:')) setPreference(key.slice('theme:'.length) as typeof preference);
    if (key.startsWith('density:')) setDensity(key.slice('density:'.length) as typeof density);
  };

  const navigationMenu = (inlineCollapsed: boolean) => (
    <Menu
      className="dwp-navigation-menu"
      mode="inline"
      inlineCollapsed={inlineCollapsed}
      selectedKeys={[selectedKey]}
      items={menuItems}
      onClick={({ key }) => selectRoute(key)}
      aria-label="Điều hướng chính"
    />
  );

  const panelContent = (
    <Tabs
      className="dwp-bottom-tabs"
      activeKey={bottomPanelTab}
      onChange={setBottomPanelTab}
      items={panelTabs.map((tab) => ({
        ...tab,
        children: (
          <div className="dwp-panel-empty">
            <Typography.Text type="secondary">
              {tab.label} chưa được kết nối trong nền tảng T013.
            </Typography.Text>
          </div>
        ),
      }))}
      aria-label="Bảng công cụ dưới"
    />
  );

  const ThemeIcon =
    preference === 'dark' ? MoonOutlined : preference === 'light' ? SunOutlined : BulbOutlined;

  return (
    <Layout className="dwp-app-layout">
      <a className="dwp-skip-link" href="#main-content">
        Bỏ qua tới nội dung
      </a>
      <Header className="dwp-topbar">
        <div className="dwp-topbar-leading">
          <Tooltip
            title={
              mobile
                ? 'Mở điều hướng'
                : collapsed
                  ? 'Mở rộng thanh điều hướng'
                  : 'Thu gọn thanh điều hướng'
            }
          >
            <Button
              type="text"
              className="dwp-icon-button"
              aria-label={
                mobile
                  ? 'Mở điều hướng'
                  : collapsed
                    ? 'Mở rộng thanh điều hướng'
                    : 'Thu gọn thanh điều hướng'
              }
              onClick={() =>
                mobile ? setMobileNavigationOpen(true) : setCollapsed((value) => !value)
              }
              icon={
                mobile ? (
                  <MenuOutlined />
                ) : collapsed ? (
                  <MenuUnfoldOutlined />
                ) : (
                  <MenuFoldOutlined />
                )
              }
            />
          </Tooltip>
          <span className="dwp-brand">DWP</span>
          <span className="dwp-header-separator" aria-hidden="true">
            /
          </span>
          <span className="dwp-header-route" aria-current="page">
            {title}
          </span>
        </div>

        <div className="dwp-topbar-actions">
          <Tooltip title="Tìm màn hình hoặc lệnh">
            <Button
              className="dwp-search-trigger"
              onClick={() => setPaletteOpen(true)}
              icon={<SearchOutlined aria-hidden="true" />}
            >
              <span className="dwp-search-label">Tìm / lệnh</span>
              <KeyHint keys="mod+k" />
            </Button>
          </Tooltip>
          <NotificationBell />
          <Dropdown menu={{ items: themeMenuItems, onClick: onThemeMenuClick }} trigger={['click']}>
            <Button
              type="text"
              className="dwp-icon-button"
              icon={<ThemeIcon />}
              aria-label="Tùy chọn giao diện và mật độ"
              title="Tùy chọn giao diện và mật độ"
            />
          </Dropdown>
          <Tooltip title={bottomPanelOpen ? 'Ẩn bảng dưới' : 'Hiện bảng dưới'}>
            <Button
              type="text"
              className="dwp-panel-toggle"
              aria-pressed={bottomPanelOpen}
              onClick={() => setBottomPanelOpen((value) => !value)}
            >
              Bảng dưới <KeyHint keys={['Ctrl', '`']} />
            </Button>
          </Tooltip>
        </div>
      </Header>

      <Layout className="dwp-work-area" hasSider={!mobile}>
        {!mobile ? (
          <Sider
            className="dwp-sider"
            width={208}
            collapsedWidth={48}
            collapsed={collapsed}
            trigger={null}
            role="navigation"
            aria-label="Điều hướng chính"
          >
            <div className="dwp-sider-main">{navigationMenu(collapsed)}</div>
            <div className="dwp-sider-footer">
              <Menu
                className="dwp-navigation-menu"
                mode="inline"
                inlineCollapsed={collapsed}
                selectedKeys={[selectedKey]}
                items={settingsMenuItems}
                aria-label="Cài đặt"
                onClick={({ key }) => selectRoute(key)}
              />
            </div>
          </Sider>
        ) : null}

        <Content className="dwp-content-column">
          {mobile ? (
            <Drawer
              className="dwp-mobile-navigation"
              title="Điều hướng"
              placement="left"
              open={mobileNavigationOpen}
              onClose={() => setMobileNavigationOpen(false)}
              size={208}
              mask={{ closable: true }}
              styles={{ body: { padding: 0 } }}
            >
              <nav aria-label="Điều hướng chính">{navigationMenu(false)}</nav>
            </Drawer>
          ) : null}
          <div id="main-content" className="dwp-main-content" tabIndex={-1}>
            {showPageHeader ? <PageHeader title={title} description={description} /> : null}
            <div className="dwp-route-content">{children}</div>
          </div>
          {!mobile && bottomPanelOpen ? (
            <section className="dwp-bottom-panel" aria-label="Bảng công cụ dưới">
              <div className="dwp-bottom-panel-toolbar">
                <Typography.Text strong>Bảng công cụ</Typography.Text>
                <Button
                  type="text"
                  size="small"
                  onClick={() => setBottomPanelOpen(false)}
                  aria-label="Đóng bảng công cụ"
                >
                  Đóng
                </Button>
              </div>
              {panelContent}
            </section>
          ) : null}
        </Content>
      </Layout>

      <Footer className="dwp-statusbar" role="status" aria-label="Trạng thái hệ thống">
        <div className="dwp-statusbar-connections">
          <ConnectionIndicator state="offline" label="Backend" />
          <ConnectionIndicator state="offline" label="Realtime" />
        </div>
        <Typography.Text className="dwp-statusbar-note">
          Chế độ nền tảng · chưa kết nối dịch vụ
        </Typography.Text>
      </Footer>

      {mobile ? (
        <Drawer
          className="dwp-mobile-bottom-panel"
          title="Bảng công cụ"
          placement="bottom"
          open={bottomPanelOpen}
          onClose={() => setBottomPanelOpen(false)}
          size="60vh"
          mask={{ closable: true }}
          styles={{ body: { padding: '0 var(--dwp-space-3)' } }}
        >
          {panelContent}
        </Drawer>
      ) : null}

      <CommandPalette
        open={paletteOpen}
        commands={commands}
        onClose={() => setPaletteOpen(false)}
      />
    </Layout>
  );
}
