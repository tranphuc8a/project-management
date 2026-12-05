import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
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
import { LANGUAGE_NATIVE_NAMES, LANGUAGE_PREFERENCES, useLanguage, useT } from '../i18n';
import { useBackendIndicatorState, useRealtimeIndicatorState } from '../api/useBackendStatus';
import { BottomPanel, PANEL_ID } from '../panels/BottomPanel';
import { DEFAULT_PANEL_PREFS } from '../panels/panel-model';
import { usePanelGeometry } from '../panels/usePanelGeometry';
import { usePanelPrefs } from '../panels/usePanelPrefs';
import { preloadRoute } from '../route-loaders';
import { NotificationBell } from '../screens/notifications/NotificationBell';
import { navigationKeyForPath, navigationRoutes, navigateTo } from './navigation';
import { ShortcutsDialog } from './ShortcutsDialog';
import { useViewMode, type ViewModeApi } from './useViewMode';
import { ViewModeContext } from './view-mode-context';
import { VIEW_SHORTCUT_KEYS } from './view-mode';
import { FocusExitPill, ViewModeAnnouncer, ViewModeButtons } from './ViewModeControls';
import './shell.css';

const { Header, Sider, Content, Footer } = Layout;

/** The product's short name is not translated. */
const PRODUCT_ABBREVIATION = 'DWP';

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

function checked(text: string, selected: boolean): string {
  return selected ? `${text} ✓` : text;
}

/**
 * Hover/keyboard focus on a menu entry starts loading that screen's code: by the time the click
 * lands the chunk is usually already here. Menu keys are the route keys (`data-menu-id` ends in it).
 */
function preloadMenuTarget(event: SyntheticEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const id = target.closest('[data-menu-id]')?.getAttribute('data-menu-id');
  if (id) preloadRoute(id.slice(id.lastIndexOf('-') + 1));
}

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

/**
 * Owns the Focus/fullscreen state (per screen, so it follows the route) and shares it with the
 * screens through `ViewModeContext`; the frame below only renders it.
 */
export function AppShell(props: AppShellProps) {
  const view = useViewMode(navigationKeyForPath(props.pathname));
  return (
    <ViewModeContext.Provider value={view}>
      <AppShellFrame {...props} view={view} />
    </ViewModeContext.Provider>
  );
}

function AppShellFrame({
  pathname,
  title,
  description,
  children,
  kind = 'flow',
  showPageBar = true,
  bottomPanelHidden = false,
  view,
}: AppShellProps & { view: ViewModeApi }) {
  const { mobile, narrow, viewportHeight } = useResponsiveShell();
  const { preference, setPreference, density, setDensity } = useDwpTheme();
  const { t, locale } = useT();
  const language = useLanguage();
  const [collapsed, setCollapsed] = useState(narrow);
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const panel = usePanelPrefs();
  // Phones open the panel in a Drawer that is never open at load, whatever was remembered for the
  // docked panel (a saved `open: true` must not cover the page on a phone).
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const columnRef = useRef<HTMLElement>(null);
  // The open tools row (Tray) is part of the page above the panel: the panel's largest size keeps
  // the body PAGE_MIN tall after it too.
  const [trayReserve, setTrayReserve] = useState(0);
  const geometry = usePanelGeometry(columnRef, panel.ratio, viewportHeight, trayReserve);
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
  // Focus / fullscreen hide the chrome by CSS (`data-view`); the bottom panel goes through its
  // own `hidden` flag so `open`/`maximized` are untouched and leaving restores them exactly.
  const panelHidden = bottomPanelHidden || view.chromeHidden;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => {
    if (!view.chromeHidden) return;
    setMobilePanelOpen(false);
    setMobileNavigationOpen(false);
  }, [view.chromeHidden]);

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
  const panelMaximized = !mobile && panel.open && panel.maximized && !panelHidden;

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
        title: t('palette.go', { name: route.label }),
        description: route.path,
        keywords: [route.key, route.path, t('palette.keyword.navigate')],
        ...(route.shortcut ? { shortcut: ['G', route.shortcut.toUpperCase()] } : {}),
        run: () => navigateTo(route.path),
      })),
      {
        id: 'repository-add',
        title: t('palette.repoAdd.title'),
        description: t('palette.repoAdd.description'),
        keywords: [t('palette.repoAdd.keywords')],
        run: () => navigateTo('/repositories?add=1'),
      },
      {
        id: 'repository-clone',
        title: t('palette.repoClone.title'),
        description: t('palette.repoClone.description'),
        keywords: [t('palette.repoClone.keywords')],
        run: () => navigateTo('/repositories?clone=1'),
      },
      {
        id: 'toggle-sidebar',
        title: collapsed ? t('palette.sidebar.expand') : t('palette.sidebar.collapse'),
        keywords: [t('palette.sidebar.keywords')],
        shortcut: ['Ctrl', 'B'],
        run: () => setCollapsed((value) => !value),
      },
      {
        id: 'toggle-bottom-panel',
        title: bottomPanelOpen ? t('palette.panel.hide') : t('palette.panel.show'),
        keywords: [t('palette.panel.keywords')],
        shortcut: ['Ctrl', '`'],
        run: () => togglePanelRef.current(true),
      },
      {
        id: 'toggle-bottom-panel-maximized',
        title: panelMaximized ? t('palette.panelMax.restore') : t('palette.panelMax.maximize'),
        keywords: [t('palette.panelMax.keywords')],
        shortcut: ['Ctrl', 'Shift', '`'],
        run: () => togglePanelMaximizedRef.current(),
      },
      {
        id: 'toggle-focus',
        title: view.mode === 'focus' ? t('palette.focus.off') : t('palette.focus.on'),
        keywords: [t('palette.focus.keywords')],
        shortcut: VIEW_SHORTCUT_KEYS.focus,
        run: view.toggleFocus,
      },
      ...(view.fullscreenAvailable
        ? [
            {
              id: 'toggle-fullscreen',
              title:
                view.mode === 'fullscreen'
                  ? t('palette.fullscreen.off')
                  : t('palette.fullscreen.on'),
              keywords: [t('palette.fullscreen.keywords')],
              shortcut: VIEW_SHORTCUT_KEYS.fullscreen,
              run: view.toggleFullscreen,
            },
          ]
        : []),
      {
        id: 'show-shortcuts',
        title: t('palette.shortcuts.title'),
        keywords: [t('palette.shortcuts.keywords')],
        shortcut: ['?'],
        run: () => setShortcutsOpen(true),
      },
    ],
    [
      bottomPanelOpen,
      collapsed,
      panelMaximized,
      t,
      view.mode,
      view.fullscreenAvailable,
      view.toggleFocus,
      view.toggleFullscreen,
    ],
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
      if (event.key === '?') {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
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
  // `locale` is the dependency: route labels are read through translated getters.
  const menuItems = useMemo(() => buildMenuItems(primaryRoutes), [locale]);
  const settingsMenuItems: NonNullable<MenuProps['items']> = [
    {
      key: 'settings',
      icon: navigationRoutes.find((route) => route.key === 'settings')?.icon,
      label: t('nav.settings'),
      title: t('nav.settings'),
    },
  ];
  const themeMenuItems = [
    { key: 'theme:system', label: checked(t('shell.theme.system'), preference === 'system') },
    { key: 'theme:dark', label: checked(t('shell.theme.dark'), preference === 'dark') },
    { key: 'theme:light', label: checked(t('shell.theme.light'), preference === 'light') },
    { type: 'divider' as const },
    { key: 'density:compact', label: checked(t('shell.density.compact'), density === 'compact') },
    {
      key: 'density:comfortable',
      label: checked(t('shell.density.comfortable'), density === 'comfortable'),
    },
    { type: 'divider' as const },
    {
      type: 'group' as const,
      label: t('language.label'),
      children: LANGUAGE_PREFERENCES.map((option) => ({
        key: `language:${option}`,
        label: checked(
          option === 'system' ? t('language.system') : LANGUAGE_NATIVE_NAMES[option],
          language.preference === option,
        ),
      })),
    },
  ];

  const onThemeMenuClick: MenuProps['onClick'] = ({ key }) => {
    if (key.startsWith('theme:')) setPreference(key.slice('theme:'.length) as typeof preference);
    if (key.startsWith('density:')) setDensity(key.slice('density:'.length) as typeof density);
    if (key.startsWith('language:')) {
      language.setPreference(key.slice('language:'.length) as typeof language.preference);
    }
  };

  const navigationMenu = (inlineCollapsed: boolean) => (
    <Menu
      className="dwp-navigation-menu"
      mode="inline"
      inlineCollapsed={inlineCollapsed}
      selectedKeys={[selectedKey]}
      items={menuItems}
      onClick={({ key }) => selectRoute(key)}
      aria-label={t('shell.nav.aria')}
    />
  );

  const ThemeIcon =
    preference === 'dark' ? MoonOutlined : preference === 'light' ? SunOutlined : BulbOutlined;

  return (
    <Layout className="dwp-app-layout" data-view={view.mode}>
      <a className="dwp-skip-link" href="#main-content">
        {t('shell.skipLink')}
      </a>
      <FocusExitPill view={view} />
      <Header className="dwp-topbar">
        <div className="dwp-topbar-leading">
          <Tooltip
            title={
              mobile
                ? t('shell.nav.open')
                : collapsed
                  ? t('shell.nav.expand')
                  : t('shell.nav.collapse')
            }
          >
            <Button
              type="text"
              className="dwp-icon-button"
              aria-label={
                mobile
                  ? t('shell.nav.open')
                  : collapsed
                    ? t('shell.nav.expand')
                    : t('shell.nav.collapse')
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
          <span className="dwp-brand">{PRODUCT_ABBREVIATION}</span>
        </div>

        <div className="dwp-topbar-actions">
          <Tooltip title={t('shell.search.tooltip')}>
            <Button
              className="dwp-search-trigger"
              onClick={() => setPaletteOpen(true)}
              icon={<SearchOutlined aria-hidden="true" />}
            >
              <span className="dwp-search-label">{t('shell.search.label')}</span>
              <KeyHint keys="mod+k" />
            </Button>
          </Tooltip>
          <NotificationBell />
          <Dropdown menu={{ items: themeMenuItems, onClick: onThemeMenuClick }} trigger={['click']}>
            <Button
              type="text"
              className="dwp-icon-button"
              icon={<ThemeIcon />}
              aria-label={t('shell.options.label')}
              title={t('shell.options.label')}
            />
          </Dropdown>
          <Tooltip title={bottomPanelOpen ? t('shell.panel.hide') : t('shell.panel.show')}>
            <Button
              type="text"
              className="dwp-panel-toggle"
              ref={panelToggleRef}
              aria-pressed={bottomPanelOpen}
              {...(mobile ? { 'aria-label': t('shell.panel.mobileLabel') } : {})}
              icon={<BorderBottomOutlined aria-hidden="true" />}
              onClick={() => togglePanel(false)}
            >
              <span className="dwp-panel-toggle-text">{t('shell.panel.toggleText')}</span>{' '}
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
            aria-label={t('shell.nav.aria')}
          >
            <div
              className="dwp-sider-main"
              onPointerOver={preloadMenuTarget}
              onFocus={preloadMenuTarget}
            >
              {navigationMenu(collapsed)}
            </div>
            <div
              className="dwp-sider-footer"
              onPointerOver={preloadMenuTarget}
              onFocus={preloadMenuTarget}
            >
              <Menu
                className="dwp-navigation-menu"
                mode="inline"
                inlineCollapsed={collapsed}
                selectedKeys={[selectedKey]}
                items={settingsMenuItems}
                aria-label={t('nav.settings')}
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
              title={t('shell.nav.drawerTitle')}
              placement="left"
              open={mobileNavigationOpen}
              onClose={() => setMobileNavigationOpen(false)}
              size={208}
              mask={{ closable: true }}
              styles={{ body: { padding: 0 } }}
            >
              <nav aria-label={t('shell.nav.aria')}>{navigationMenu(false)}</nav>
            </Drawer>
          ) : null}
          <Page
            kind={kind}
            title={title}
            description={description}
            bar={showPageBar}
            actions={showPageBar ? <ViewModeButtons view={view} /> : undefined}
            scrollResetKey={pathname}
            onTrayReserveChange={setTrayReserve}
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
              hidden={panelHidden}
              onClose={() => togglePanel(false)}
              autoFollow={panel.autoFollow}
              onAutoFollowChange={panel.setAutoFollow}
              focusOnMount={focusPanelOnOpen.current}
            />
          ) : null}
        </Content>
      </Layout>

      <Footer className="dwp-statusbar" role="status" aria-label={t('shell.statusbar.aria')}>
        <div className="dwp-statusbar-connections">
          <ConnectionIndicator state={backendState} label={t('shell.statusbar.backend')} />
          <ConnectionIndicator state={realtimeState} label={t('shell.statusbar.realtime')} />
        </div>
      </Footer>

      {mobile ? (
        <Drawer
          className="dwp-mobile-bottom-panel"
          title={t('shell.panel.mobileLabel')}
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

      <ViewModeAnnouncer view={view} />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <CommandPalette
        open={paletteOpen}
        commands={commands}
        onClose={() => setPaletteOpen(false)}
      />
    </Layout>
  );
}
