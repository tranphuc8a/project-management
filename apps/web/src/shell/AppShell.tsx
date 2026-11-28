import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BorderBottomOutlined,
  BulbOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  MoonOutlined,
  SearchOutlined,
  SunOutlined,
} from '@ant-design/icons';
import { Button, Drawer, Dropdown, Layout, Menu, Tooltip, type MenuProps } from 'antd';
import {
  CommandPalette,
  ConnectionIndicator,
  KeyHint,
  Page,
  useDwpTheme,
  type PageKind,
  type PaletteCommand,
} from '../design-system';
import { useBackendIndicatorState, useRealtimeIndicatorState } from '../api/useBackendStatus';
import { BottomPanel, PANEL_ID } from '../panels/BottomPanel';
import { DEFAULT_PANEL_PREFS } from '../panels/panel-model';
import { usePanelGeometry } from '../panels/usePanelGeometry';
import { usePanelPrefs } from '../panels/usePanelPrefs';
import { NotificationBell } from '../screens/notifications/NotificationBell';
import { navigationKeyForPath, navigationRoutes, navigateTo } from './navigation';
import './shell.css';

const { Header, Sider, Content, Footer } = Layout;

type AppShellProps = {
  pathname: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** `flow` (default) scrolls inside the page body; `workbench` hands its height to panes. */
  kind?: PageKind;
  /** false: no page bar (design-system gallery, harnesses). */
  showPageBar?: boolean;
  /**
   * Hides the docked bottom panel (CSS only: it stays mounted, so its tabs and polling keep
   * going) and gives the page the whole column. For Focus/Fullscreen modes.
   */
  bottomPanelHidden?: boolean;
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"], .xterm'),
  );
}

function useResponsiveShell() {
  const [size, setSize] = useState(() =>
    typeof window === 'undefined'
      ? { width: 1280, height: 900 }
      : { width: window.innerWidth, height: window.innerHeight },
  );
  useEffect(() => {
    const update = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return {
    mobile: size.width <= 768,
    narrow: size.width <= 1024,
    viewportHeight: size.height,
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
  kind = 'flow',
  showPageBar = true,
  bottomPanelHidden = false,
}: AppShellProps) {
  const { mobile, narrow, viewportHeight } = useResponsiveShell();
  const { preference, setPreference, density, setDensity } = useDwpTheme();
  const [collapsed, setCollapsed] = useState(narrow);
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const panel = usePanelPrefs();
  // Phones open the panel in a Drawer that is never open at load, whatever was remembered for the
  // docked panel (a saved `open: true` must not cover the page on a phone).
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const columnRef = useRef<HTMLElement>(null);
  const geometry = usePanelGeometry(columnRef, panel.ratio, viewportHeight);
  const backendState = useBackendIndicatorState();
  const realtimeState = useRealtimeIndicatorState();
  const bottomPanelOpen = mobile ? mobilePanelOpen : panel.open;
  const setBottomPanelOpen = (open: boolean) => {
    if (mobile) setMobilePanelOpen(open);
    else panel.setOpen(open);
  };
  const panelToggleRef = useRef<HTMLButtonElement>(null);
  const panelReturnFocus = useRef<HTMLElement | null>(null);
  const focusPanelOnOpen = useRef(false);
  const selectedKey = navigationKeyForPath(pathname);

  useEffect(() => {
    if (narrow) setCollapsed(true);
    else setCollapsed(false);
  }, [narrow]);

  // Opening from the keyboard moves focus into the panel (active tab); closing it while focus is
  // inside returns focus to where it was before, else to the toggle button.
  const togglePanel = (viaKeyboard: boolean) => {
    if (!bottomPanelOpen) {
      panelReturnFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      focusPanelOnOpen.current = viaKeyboard && !mobile;
      setBottomPanelOpen(true);
      return;
    }
    const host = document.getElementById(PANEL_ID);
    const focusInside = host?.contains(document.activeElement) ?? false;
    setBottomPanelOpen(false);
    if (focusInside) {
      window.requestAnimationFrame(() => {
        const target = panelReturnFocus.current?.isConnected
          ? panelReturnFocus.current
          : panelToggleRef.current;
        target?.focus();
      });
    }
  };
  const togglePanelRef = useRef(togglePanel);
  togglePanelRef.current = togglePanel;

  // Maximize: the panel takes the whole column and the page is hidden (not unmounted). Opening
  // the panel this way maximizes it at once; the drawer has no such state.
  const togglePanelMaximized = () => {
    if (mobile) return;
    if (!panel.open) {
      panel.setOpen(true);
      panel.setMaximized(true);
      return;
    }
    panel.setMaximized((value) => !value);
  };
  const togglePanelMaximizedRef = useRef(togglePanelMaximized);
  togglePanelMaximizedRef.current = togglePanelMaximized;
  const panelMaximized = !mobile && panel.open && panel.maximized && !bottomPanelHidden;

  // Moving to another screen leaves maximize: the page you navigated to must be visible.
  const lastPathname = useRef(pathname);
  useEffect(() => {
    if (lastPathname.current === pathname) return;
    lastPathname.current = pathname;
    panel.setMaximized(false);
  }, [pathname, panel.setMaximized]);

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
        id: 'repository-add',
        title: 'Thêm repository',
        description: 'Đăng ký thư mục có sẵn (kể cả chưa phải git)',
        keywords: ['repo', 'repository', 'git', 'thêm', 'đăng ký', 'init'],
        run: () => navigateTo('/repositories?add=1'),
      },
      {
        id: 'repository-clone',
        title: 'Clone repository từ remote',
        description: 'Clone URL vào một thư mục và đăng ký vào danh sách',
        keywords: ['repo', 'repository', 'git', 'clone', 'remote'],
        run: () => navigateTo('/repositories?clone=1'),
      },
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
        run: () => togglePanelRef.current(true),
      },
      {
        id: 'toggle-bottom-panel-maximized',
        title: panelMaximized ? 'Khôi phục kích thước bảng dưới' : 'Phóng to bảng dưới',
        keywords: ['terminal', 'output', 'panel', 'maximize', 'tối đa', 'toàn cột'],
        shortcut: ['Ctrl', 'Shift', '`'],
        run: () => togglePanelMaximizedRef.current(),
      },
    ],
    [bottomPanelOpen, collapsed, panelMaximized],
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
        if (event.shiftKey) togglePanelMaximizedRef.current();
        else togglePanelRef.current(true);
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
              ref={panelToggleRef}
              aria-pressed={bottomPanelOpen}
              {...(mobile ? { 'aria-label': 'Bảng công cụ' } : {})}
              icon={<BorderBottomOutlined aria-hidden="true" />}
              onClick={() => togglePanel(false)}
            >
              <span className="dwp-panel-toggle-text">Bảng dưới</span>{' '}
              <KeyHint keys={['Ctrl', '`']} />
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

        <Content
          ref={columnRef}
          className="dwp-content-column"
          data-panel-state={panelMaximized ? 'maximized' : undefined}
        >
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
          <Page
            kind={kind}
            title={title}
            description={description}
            bar={showPageBar}
            scrollResetKey={pathname}
          >
            {children}
          </Page>
          {!mobile && bottomPanelOpen ? (
            <BottomPanel
              variant="docked"
              tab={panel.tab}
              onTabChange={panel.setTab}
              height={geometry.height}
              bounds={geometry.bounds}
              onHeightChange={(height) => panel.setRatio(geometry.ratioFor(height))}
              onResetSize={() => panel.setRatio(DEFAULT_PANEL_PREFS.ratio)}
              maximized={panelMaximized}
              onToggleMaximized={togglePanelMaximized}
              hidden={bottomPanelHidden}
              onClose={() => togglePanel(false)}
              autoFollow={panel.autoFollow}
              onAutoFollowChange={panel.setAutoFollow}
              focusOnMount={focusPanelOnOpen.current}
            />
          ) : null}
        </Content>
      </Layout>

      <Footer className="dwp-statusbar" role="status" aria-label="Trạng thái hệ thống">
        <div className="dwp-statusbar-connections">
          <ConnectionIndicator state={backendState} label="Backend" />
          <ConnectionIndicator state={realtimeState} label="Realtime" />
        </div>
      </Footer>

      {mobile ? (
        <Drawer
          className="dwp-mobile-bottom-panel"
          title="Bảng công cụ"
          placement="bottom"
          open={bottomPanelOpen}
          onClose={() => setMobilePanelOpen(false)}
          size="70dvh"
          mask={{ closable: true }}
          destroyOnHidden
          styles={{ body: { padding: 0 } }}
        >
          <BottomPanel
            variant="drawer"
            tab={panel.tab}
            onTabChange={panel.setTab}
            onClose={() => setMobilePanelOpen(false)}
            autoFollow={panel.autoFollow}
            onAutoFollowChange={panel.setAutoFollow}
          />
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
