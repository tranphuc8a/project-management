import { expect, test, type Page } from '@playwright/test';
import { installLayoutMock, LayoutApi, layoutRoutes } from './layout-support';

// Performance regression guard (docs/design/13-performance.md). Nothing here is a wall-clock
// threshold that a loaded machine could trip: it checks the structure that makes screens open fast.
//   1. After the first paint every route chunk is fetched in idle time, so a click downloads no code.
//   2. Hovering a menu entry fetches that screen's chunk even when idle time never comes.
// Route modules are recognised by name in both the dev server (`/src/screens/x/XRoutes.tsx`) and the
// production build (`/assets/XRoutes-<hash>.js`). Mocked API only.

test.describe.configure({ timeout: 120_000 });

const ROUTE_CHUNK =
  /([\w]*(?:Routes|OverviewScreen|NotificationsScreen))(?:[.-][\w-]*)?\.(?:tsx|js)$/;
const ROUTE_KEYS_AFTER_OVERVIEW = layoutRoutes.filter((route) => route.key !== 'overview');

function trackRouteChunks(page: Page): string[] {
  const requested: string[] = [];
  page.on('request', (request) => {
    const match = ROUTE_CHUNK.exec(new URL(request.url()).pathname);
    if (match?.[1]) requested.push(match[1]);
  });
  return requested;
}

async function openMenu(page: Page, key: string) {
  await page.locator(`.dwp-sider li[data-menu-id$="-${key}"]`).click();
}

test('every route chunk is already fetched when the user clicks', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installLayoutMock(page, new LayoutApi());
  const requested = trackRouteChunks(page);
  await page.goto('/');
  await expect(page.getByRole('main')).toBeVisible();

  // The idle warm-up fetches the 12 other routes one at a time; the entry route (overview) was
  // fetched by the first paint itself, so all 13 names show up once the warm-up has gone through.
  await expect
    .poll(() => new Set(requested).size, { timeout: 90_000, intervals: [250] })
    .toBeGreaterThanOrEqual(ROUTE_KEYS_AFTER_OVERVIEW.length + 1);
  await page.waitForLoadState('networkidle');

  const before = requested.length;
  const durations: Record<string, number> = {};
  for (const route of ROUTE_KEYS_AFTER_OVERVIEW) {
    const started = Date.now();
    await openMenu(page, route.key);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    durations[route.key] = Date.now() - started;
  }
  // No click caused a new route-chunk download.
  expect(requested.slice(before)).toEqual([]);
  console.info(`[perf-navigation] click-to-heading ms ${JSON.stringify(durations)}`);
});

test('hovering a menu entry fetches its chunk without waiting for idle time', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  // The browser never reports idle time: only the hover can start the download.
  await page.addInitScript(() => {
    (window as unknown as { requestIdleCallback: unknown }).requestIdleCallback = () => 0;
    (window as unknown as { cancelIdleCallback: unknown }).cancelIdleCallback = () => undefined;
  });
  await installLayoutMock(page, new LayoutApi());
  const requested = trackRouteChunks(page);
  await page.goto('/');
  await expect(page.getByRole('main')).toBeVisible();
  await page.waitForTimeout(500);
  expect(requested.some((name) => /Ports/.test(name))).toBe(false);

  await page.locator('.dwp-sider li[data-menu-id$="-ports"]').hover();
  await expect.poll(() => requested.some((name) => /Ports/.test(name))).toBe(true);
});
