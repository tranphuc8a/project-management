import { readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect as baseExpect, test, type Page } from '@playwright/test';
import {
  installLayoutMock,
  LayoutApi,
  layoutRoutes,
  measureLayout,
  presetBottomPanel,
} from './layout-support';
import { captureRuntimeErrors, expectNoSeriousAxeViolations } from './support';

// ---------------------------------------------------------------------------
// LR-7 (T090): the layout acceptance matrix of docs/design/10-layout-redesign.md §G that no spec
// owns yet. It measures, on all 13 routes with the mocked API (layout-support.ts), the states the
// per-WP specs do not reach: the bottom panel dragged to its largest size, maximised and shown as a
// Drawer, Focus on every route, and the tools row (Tray) open while the panel is at its largest.
//
// What other specs already prove is NOT repeated here (see docs/ux-reviews/phase10.md):
//   AC-1/AC-2 default sizes, one scroller per region ... layout-shell.spec.ts, bottom-panel.spec.ts
//   AC-3/AC-4/AC-5 ListView rows, tiers, columns ....... list-views.spec.ts
//   AC-6/AC-7/AC-10/AC-13 (Git) ........................ repos-heavy.spec.ts, repos-lr5c.spec.ts
//   AC-8 terminal host heights ......................... terminals-layout.spec.ts
//   AC-9 Focus/Fullscreen behaviour .................... focus-mode.spec.ts
//   AC-11 language switch .............................. i18n.spec.ts
// ---------------------------------------------------------------------------

const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 240_000 });

const SRC = join(import.meta.dirname, '..', 'src');

async function settle(page: Page, title = true) {
  await expect(page.getByRole('main')).toBeVisible();
  // The page title is in the bar at every width but the narrowest, where only the heading exists.
  if (title) await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  else await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached();
  // Lists and charts finish their first render, then a resize reflows them.
  await page.waitForTimeout(500);
}

function log(label: string, values: Record<string, number | string | boolean>) {
  const text = `${label} ${JSON.stringify(values)}`;
  test.info().annotations.push({ type: label, description: JSON.stringify(values) });
  console.log(`LR7 ${text}`);
}

async function noPageScroll(page: Page, label: string) {
  const metrics = await measureLayout(page);
  expect(metrics.scrollHeight, `page scrolls: ${label}`).toBeLessThanOrEqual(metrics.innerHeight);
  expect(metrics.scrollWidth, `page overflows sideways: ${label}`).toBeLessThanOrEqual(
    metrics.innerWidth,
  );
  return metrics;
}

/** Drags the docked panel to its largest size with the keyboard, as a user would. */
async function dragPanelToLargest(page: Page) {
  const handle = page.getByRole('separator', { name: /chiều cao/ });
  await handle.focus();
  await page.keyboard.press('End');
  await page.waitForTimeout(250);
}

const trayOpen = async (page: Page) =>
  (await page.locator('.dwp-tray[data-open="true"]').count()) > 0;

for (const route of layoutRoutes) {
  test.describe(`AC-1/2/9/13 · ${route.key}`, () => {
    test(`the bottom panel at its largest, maximised, and Focus never scroll the page and keep the body usable`, async ({
      page,
    }) => {
      const errors = captureRuntimeErrors(page);
      await page.emulateMedia({ colorScheme: 'dark' });
      await presetBottomPanel(page, true);
      await installLayoutMock(page, new LayoutApi());

      // --- Docked sizes: 1280x720 and 1024x768, the panel dragged to its largest size ---------
      for (const size of [
        { name: '1280x720', width: 1280, height: 720 },
        { name: '1024x768', width: 1024, height: 768 },
      ]) {
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(route.path);
        await settle(page);
        await dragPanelToLargest(page);
        const label = `${route.key} ${size.name} panel at largest`;
        const metrics = await noPageScroll(page, label);
        const withTray = await trayOpen(page);
        // AC-2: the body of the page keeps 320px even with its tools row open (docs/10 asks 300).
        expect(
          metrics.content?.height ?? 0,
          `page body too short: ${label}`,
        ).toBeGreaterThanOrEqual(320);
        // The panel stays inside the window, above the 24px status bar.
        expect(metrics.panel, `panel missing: ${label}`).not.toBeNull();
        expect(metrics.panel?.bottom ?? Infinity, label).toBeLessThanOrEqual(size.height - 24 + 1);
        log('AC-2', {
          route: route.key,
          size: size.name,
          body: metrics.content?.height ?? 0,
          panel: metrics.panel?.height ?? 0,
          trayOpen: withTray,
        });
        if (size.name === '1280x720') {
          // AC-13: no serious axe violation with the panel at its largest.
          await expectNoSeriousAxeViolations(page, label);
        }
      }

      // --- Maximised at 1280x720: the panel is the column, the page is hidden ------------------
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto(route.path);
      await settle(page);
      await page.getByRole('button', { name: 'Phóng to bảng công cụ' }).click();
      await page.waitForTimeout(250);
      const maximised = await noPageScroll(page, `${route.key} maximised`);
      const column = await page.locator('.dwp-content-column').boundingBox();
      expect(
        Math.abs((maximised.panel?.height ?? 0) - (column?.height ?? 0)),
        `maximised panel is the column: ${route.key}`,
      ).toBeLessThanOrEqual(1);
      expect(maximised.panel?.bottom ?? Infinity).toBeLessThanOrEqual(696 + 1);
      await page.getByRole('button', { name: 'Khôi phục kích thước bảng công cụ' }).click();
      await expect(page.locator('.dwp-page')).toBeVisible();
      await noPageScroll(page, `${route.key} restored`);

      // --- Focus: chrome gone, the page takes (at least) 98% of the window -----------------------
      await page.emulateMedia({ colorScheme: 'light' });
      await page.keyboard.press('Control+Shift+F');
      const pill = page.locator('.dwp-view-pill');
      await expect(pill, `Focus pill: ${route.key}`).toBeVisible();
      for (const selector of ['.dwp-topbar', '.dwp-sider', '.dwp-statusbar', '.dwp-bottom-panel']) {
        await expect(
          page.locator(selector).first(),
          `${selector} in Focus: ${route.key}`,
        ).not.toBeVisible();
      }
      const focus = await noPageScroll(page, `${route.key} focus`);
      const main = await page.locator('#main-content').boundingBox();
      const share = (main?.height ?? 0) / focus.innerHeight;
      expect(share, `Focus main area share: ${route.key}`).toBeGreaterThanOrEqual(0.98);
      log('AC-9', { route: route.key, mainShare: Math.round(share * 1000) / 1000 });
      await expectNoSeriousAxeViolations(page, `${route.key} focus light`);
      await pill.click();
      await expect(page.locator('.dwp-app-layout')).toHaveAttribute('data-view', 'normal');

      expect(errors).toEqual([]);
    });

    test(`the bottom panel as a Drawer on 768x1024 and 390x844 does not scroll the page`, async ({
      page,
    }) => {
      await installLayoutMock(page, new LayoutApi());
      for (const size of [
        { name: '768x1024', width: 768, height: 1024 },
        { name: '390x844', width: 390, height: 844 },
      ]) {
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(route.path);
        await settle(page, false);
        const label = `${route.key} ${size.name}`;
        await noPageScroll(page, `${label} drawer closed`);
        // The bar keeps its title whole: the actions give way (icon only), the title is never cut.
        const heading = page.getByRole('heading', { level: 1 }).first();
        const title = await heading.evaluate((element) => ({
          width: Math.round(element.getBoundingClientRect().width),
          cut: element.scrollWidth > element.clientWidth + 1,
        }));
        log('AC-1', { route: route.key, size: size.name, titleWidth: title.width });
        expect(title.width, `page title has no room: ${label}`).toBeGreaterThan(0);
        expect(title.cut, `page title is cut: ${label}`).toBe(false);
        const toggle = page.getByRole('button', { name: 'Bảng công cụ' });
        await toggle.click();
        const drawer = page.getByRole('dialog', { name: 'Bảng công cụ' });
        await expect(drawer, `drawer: ${label}`).toBeVisible();
        const box = await drawer.boundingBox();
        // 70dvh, inside the window.
        expect(Math.abs((box?.height ?? 0) - 0.7 * size.height), label).toBeLessThanOrEqual(3);
        await noPageScroll(page, `${label} drawer open`);
        await page.keyboard.press('Escape');
        await expect(drawer).toHaveCount(0);
      }
    });
  });
}

test.describe('AC-2 · the tools row counts against the panel limit', () => {
  test('Projects, 1280x720: tools row open, panel dragged to its largest: body 320px (was 283px)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await presetBottomPanel(page, true);
    await installLayoutMock(page, new LayoutApi());
    await page.goto('/projects');
    await settle(page);
    // At 1280px the tools row is open by default.
    await expect(page.locator('.dwp-tray')).toHaveAttribute('data-open', 'true');
    const tray = (await page.locator('.dwp-tray-row').boundingBox())?.height ?? 0;
    expect(tray).toBeGreaterThan(30);

    await dragPanelToLargest(page);
    const opened = await noPageScroll(page, 'tray open, panel largest');
    expect(opened.content?.height ?? 0).toBeGreaterThanOrEqual(320);
    // Exactly the column, minus the bar (36), the tools row and the 320px of body.
    const column = (await page.locator('.dwp-content-column').boundingBox())?.height ?? 0;
    expect(Math.abs((opened.panel?.height ?? 0) - (column - 36 - tray - 320))).toBeLessThanOrEqual(
      2,
    );

    // Closing the row gives its height to the panel limit: dragging again makes the panel taller.
    await page.keyboard.press('Control+Shift+L');
    await expect(page.locator('.dwp-tray')).toHaveAttribute('data-open', 'false');
    await dragPanelToLargest(page);
    const closed = await noPageScroll(page, 'tray closed, panel largest');
    expect(closed.content?.height ?? 0).toBeGreaterThanOrEqual(320);
    expect((closed.panel?.height ?? 0) - (opened.panel?.height ?? 0)).toBeGreaterThanOrEqual(
      Math.floor(tray) - 2,
    );

    // Opening it again pulls the panel back so the body is not squeezed under 320px.
    await page.keyboard.press('Control+Shift+L');
    await expect(page.locator('.dwp-tray')).toHaveAttribute('data-open', 'true');
    await expect
      .poll(async () => (await measureLayout(page)).content?.height ?? 0)
      .toBeGreaterThanOrEqual(320);
    log('AC-2', {
      route: 'projects',
      trayRow: Math.round(tray),
      bodyTrayOpenLargest: opened.content?.height ?? 0,
      panelTrayOpenLargest: opened.panel?.height ?? 0,
      panelTrayClosedLargest: closed.panel?.height ?? 0,
    });
  });
});

test.describe('AC-11 · the language reaches antd, <html lang> and the formats', () => {
  test('the pager and the dates follow the language, and the other tab is not needed', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installLayoutMock(page, new LayoutApi());
    await page.goto('/projects');
    await settle(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
    const pager = page.locator('.ant-pagination').first();
    await expect(pager).toBeVisible();
    const vietnamese = await pager.innerText();

    await page.evaluate(() => window.localStorage.setItem('dwp.ui.language', 'en'));
    await page.reload();
    await settle(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const english = await page.locator('.ant-pagination').first().innerText();
    // antd's own strings come from its locale, not from our dictionary.
    expect(english).not.toEqual(vietnamese);
    expect(english).not.toMatch(/trang/i);
    // Intl: the same instant reads differently under `vi` and `en`.
    const formats = await page.evaluate(() => {
      const at = Date.UTC(2026, 10, 28, 15, 4, 0);
      const render = (locale: string) =>
        new Intl.DateTimeFormat(locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: 'UTC',
        }).format(at);
      return { vi: render('vi'), en: render('en'), lang: document.documentElement.lang };
    });
    expect(formats.vi).not.toEqual(formats.en);
    log('AC-11', {
      lang: formats.lang,
      pagerVi: vietnamese.replace(/\s+/g, ' '),
      pagerEn: english.replace(/\s+/g, ' '),
    });
  });
});

// --- AC-12: tokens and one frame/tab style, from the source ---------------------------------------

function sourceFiles(dir: string, extensions: string[]): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path, extensions);
    return extensions.some((extension) => path.endsWith(extension)) ? [path] : [];
  });
}

test.describe('AC-12 · one section frame and tab style', () => {
  test('the legacy frame classes have a single CSS definition and every tab strip is one component', () => {
    const css = sourceFiles(SRC, ['.css']);
    const defining = css.filter((file) =>
      /(^|\n)\s*\.dwp-(project|exec)-panel\b[^{]*\{/.test(readFileSync(file, 'utf8')),
    );
    // projects.css and executions.css used to carry one copy each; layout.css holds the only one.
    expect(defining.map((file) => file.slice(SRC.length + 1))).toEqual([
      join('design-system', 'layout', 'layout.css'),
    ]);

    // Tab strips: the shared `TabStrip` plus the two antd `Tabs` still in Environments and the
    // advanced-Git harness (backlog: LR-7 follow-up). The count may only go down.
    const antdTabs = sourceFiles(SRC, ['.tsx']).filter((file) =>
      /import\s*\{[^}]*\bTabs\b[^}]*\}\s*from 'antd'/.test(readFileSync(file, 'utf8')),
    );
    log('AC-12', {
      legacyFrameClassDefinitions: defining.length,
      antdTabsFiles: antdTabs.length,
    });
    expect(antdTabs.length).toBeLessThanOrEqual(2);
  });
});

// --- Evidence: screenshots for docs/ux-reviews/phase10.md (only with UX_EVIDENCE_DIR) -------------
//
// UX_EVIDENCE_DIR=docs/ux-reviews/assets/phase10 npx playwright test e2e/layout.spec.ts -g evidence
// A small set on purpose: the main screens after Phase 10 in both themes, both languages and the
// two window sizes the redesign is judged on.

const evidenceDir = process.env.UX_EVIDENCE_DIR;

type Shot = {
  name: string;
  path: string;
  scheme: 'dark' | 'light';
  language: 'vi' | 'en';
  size: { width: number; height: number };
  panel?: 'open' | 'closed';
  prepare?: (page: Page) => Promise<void>;
};

const desktop = { width: 1280, height: 720 };
const phone = { width: 390, height: 844 };
const repoPath = '/repositories/r-alpha';

const shots: Shot[] = [
  { name: 'overview', path: '/', scheme: 'dark', language: 'vi', size: desktop },
  { name: 'projects', path: '/projects', scheme: 'dark', language: 'vi', size: desktop },
  { name: 'executions', path: '/executions', scheme: 'dark', language: 'vi', size: desktop },
  { name: 'terminals', path: '/terminals', scheme: 'dark', language: 'vi', size: desktop },
  { name: 'repository', path: repoPath, scheme: 'dark', language: 'vi', size: desktop },
  { name: 'projects', path: '/projects', scheme: 'light', language: 'en', size: desktop },
  { name: 'terminals', path: '/terminals', scheme: 'light', language: 'en', size: desktop },
  { name: 'repository', path: repoPath, scheme: 'light', language: 'en', size: desktop },
  {
    name: 'projects-panel-max',
    path: '/projects',
    scheme: 'dark',
    language: 'vi',
    size: desktop,
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Phóng to bảng công cụ' }).click();
      await page.waitForTimeout(250);
    },
  },
  {
    name: 'terminals-focus',
    path: '/terminals',
    scheme: 'dark',
    language: 'vi',
    size: desktop,
    prepare: async (page) => {
      await page.keyboard.press('Control+Shift+F');
      await expect(page.locator('.dwp-view-pill')).toBeVisible();
    },
  },
  {
    name: 'projects',
    path: '/projects',
    scheme: 'dark',
    language: 'vi',
    size: phone,
    panel: 'closed',
  },
  {
    name: 'terminals',
    path: '/terminals',
    scheme: 'dark',
    language: 'vi',
    size: phone,
    panel: 'closed',
  },
  { name: 'overview', path: '/', scheme: 'light', language: 'en', size: phone, panel: 'closed' },
  {
    name: 'repository',
    path: repoPath,
    scheme: 'light',
    language: 'en',
    size: phone,
    panel: 'closed',
  },
];

test.describe('evidence', () => {
  test.skip(!evidenceDir, 'set UX_EVIDENCE_DIR to write the screenshots');
  test.setTimeout(420_000);

  for (const shot of shots) {
    const file = `${shot.name}-${shot.scheme}-${shot.language}-${shot.size.width}.jpg`;
    test(file, async ({ page }) => {
      await page.emulateMedia({ colorScheme: shot.scheme });
      await page.addInitScript(
        ([key, value]) => window.localStorage.setItem(key as string, value as string),
        ['dwp.ui.language', shot.language],
      );
      await presetBottomPanel(page, (shot.panel ?? 'open') === 'open');
      await page.setViewportSize(shot.size);
      const api = new LayoutApi();
      api.repos.addRepo({ id: 'r-alpha', name: 'alpha-web', path: '/work/alpha-web' });
      api.repos.addRepo({ id: 'r-beta', name: 'beta-api', path: '/work/beta-api' });
      await installLayoutMock(page, api);
      await page.goto(shot.path);
      await settle(page, shot.size.width > 768);
      if (shot.path.startsWith('/terminals') && shot.size.width > 768) {
        await expect(page.locator('.dwp-terminal-host .xterm-rows').first()).toContainText('$');
      }
      if (shot.path === repoPath) {
        await expect(page.getByRole('tablist').first()).toBeVisible();
      }
      await shot.prepare?.(page);
      await page.waitForTimeout(300);
      await mkdir(evidenceDir ?? '', { recursive: true });
      await page.screenshot({ path: join(evidenceDir ?? '', file), type: 'jpeg', quality: 72 });
    });
  }
});
