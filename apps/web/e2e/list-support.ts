import { expect, type Locator, type Page } from '@playwright/test';

// Helpers for the list frame v2 (docs/design/10-layout-redesign.md §C): the tools row lives in the
// page's Tray (open by default from 1280px, closed below) and the density and columns live in the
// "Hiển thị" dialog. Screens that still use the old toolbar have neither, so every helper is a
// no-op there.

export type ListSizeName = 'small' | 'normal' | 'large' | 'huge';
export const sizeNames: Record<ListSizeName, string> = {
  small: 'Nhỏ',
  normal: 'Vừa',
  large: 'Lớn',
  huge: 'Rất lớn',
};

/** Opens the page's tools row when it is closed (narrow viewports start closed). */
export async function ensureTools(page: Page) {
  const toggle = page.locator('.dwp-tools-toggle');
  // The tray only exists once the list has loaded; screens without one just wait this out.
  await toggle.waitFor({ state: 'attached', timeout: 3000 }).catch(() => undefined);
  if ((await toggle.count()) === 0) return;
  if ((await toggle.getAttribute('aria-expanded')) === 'false') {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // The tray animates open; its controls are inert until it finishes.
    await expect(page.locator('.dwp-tray')).toHaveAttribute('data-open', 'true');
  }
}

export const displayButton = (page: Page) =>
  page.getByRole('button', { name: 'Hiển thị', exact: true });
export const displayDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Tùy chọn hiển thị' });
export const filtersButton = (page: Page) =>
  page.getByRole('button', { name: /^Bộ lọc( \(\d+\))?$/ });
export const filtersDialog = (page: Page) => page.getByRole('dialog', { name: /^Bộ lọc/ });

/**
 * Opens a tools dialog through its trigger button. The trigger's aria-expanded is the truth: a
 * dialog that was just closed with Esc stays in the DOM for its leave animation, and clicking
 * inside it would hit a node that is about to be removed.
 */
async function openToolDialog(page: Page, trigger: Locator, dialog: Locator) {
  await ensureTools(page);
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
    await expect(dialog).toHaveCount(0);
    await trigger.click();
  }
  await expect(dialog).toBeVisible();
  // Let the opening animation finish so the controls inside are stable.
  // (the input of an antd button-style Radio is zero-sized by design: its label is the control.)
  await expect(
    dialog.locator('button, label, input:not(.ant-radio-button-input)').first(),
  ).toBeVisible();
  return dialog;
}

export const openDisplay = (page: Page) =>
  openToolDialog(page, displayButton(page), displayDialog(page));

export const openFilters = (page: Page) =>
  openToolDialog(page, filtersButton(page), filtersDialog(page));

/** Picks a density wherever it lives (the "Hiển thị" dialog, or the old toolbar's own group). */
export async function setSize(page: Page, size: ListSizeName) {
  await ensureTools(page);
  const group = page.getByRole('group', { name: 'Cỡ hiển thị' });
  if (await displayButton(page).count()) {
    await openDisplay(page);
    await group.getByRole('button', { name: sizeNames[size], exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(displayDialog(page)).toHaveCount(0);
  } else {
    await group.getByRole('button', { name: sizeNames[size], exact: true }).click();
  }
}

/** Header names of the table currently shown (waits for the table: it can start as rows). */
export async function tableHeaders(page: Page): Promise<string[]> {
  const cells = page.locator('.dwp-lv[data-mode="detail"] thead th');
  await cells.first().waitFor();
  return cells.evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()));
}

/** The `data-field` ids drawn for one item (a card, a row or a table row). */
export const fieldIdsOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .locator('[data-field]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-field') ?? ''));

/** The list (`ul`) or table that carries this accessible name, whichever mode the screen is in. */
export const listArea = (page: Page, name: string) =>
  page.locator(`ul[aria-label="${name}"], table[aria-label="${name}"]`);

/** One locator per item of that list or table (cards/rows or table body rows). */
export const listRows = (page: Page, name: string) =>
  listArea(page, name).locator(':scope > li, :scope > tbody > tr.ant-table-row');
