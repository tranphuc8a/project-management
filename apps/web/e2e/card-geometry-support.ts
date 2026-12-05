import { expect, type Page } from '@playwright/test';

// FB-E: measures the real layout of the cards (and rows) of a ListView. Two text pieces of one
// card must never overlap, no text may leave its card, and the cards of one grid row are equally
// tall. The visible box of a text is its range box cut by every ancestor that clips (overflow),
// so text shortened with an ellipsis counts by what is drawn, not by its full length.

export type CardGeometry = {
  items: number;
  /** "text A" ∩ "text B" for every pair whose visible boxes overlap by more than 1px. */
  overlaps: string[];
  /** Texts drawn outside the box of their own card. */
  escapes: string[];
  /** Largest difference of height between cards that share a grid row. */
  rowHeightSpread: number;
};

export async function measureCards(
  page: Page,
  selector = '.dwp-lv-card, .dwp-lv-row',
): Promise<CardGeometry> {
  return page.evaluate((itemSelector) => {
    type Box = { left: number; top: number; right: number; bottom: number };
    const clipOf = (element: Element, within: Element): Box | null => {
      let box: Box | null = null;
      for (let node: Element | null = element; node && node !== within; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
        const rect = node.getBoundingClientRect();
        const next = {
          left: style.overflowX === 'visible' ? -Infinity : rect.left,
          right: style.overflowX === 'visible' ? Infinity : rect.right,
          top: style.overflowY === 'visible' ? -Infinity : rect.top,
          bottom: style.overflowY === 'visible' ? Infinity : rect.bottom,
        };
        box = box
          ? {
              left: Math.max(box.left, next.left),
              right: Math.min(box.right, next.right),
              top: Math.max(box.top, next.top),
              bottom: Math.min(box.bottom, next.bottom),
            }
          : next;
      }
      return box;
    };
    const hidden = (element: Element): boolean => {
      for (let node: Element | null = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          return true;
        }
      }
      return false;
    };

    const result = {
      items: 0,
      overlaps: [] as string[],
      escapes: [] as string[],
      rows: new Map<number, number[]>(),
    };
    const items = [...document.querySelectorAll(itemSelector)];
    result.items = items.length;
    for (const item of items) {
      const itemRect = item.getBoundingClientRect();
      if (item.classList.contains('dwp-lv-card')) {
        const key = Math.round(itemRect.top);
        const bucket = [...result.rows.keys()].find((top) => Math.abs(top - key) <= 2) ?? key;
        result.rows.set(bucket, [...(result.rows.get(bucket) ?? []), itemRect.height]);
      }
      const pieces: Array<{ text: string; box: Box }> = [];
      const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = (node.textContent ?? '').trim();
        const parent = node.parentElement;
        if (!text || !parent || hidden(parent)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) continue;
        let box: Box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
        const clip = clipOf(parent, item.parentElement ?? document.body);
        if (clip) {
          box = {
            left: Math.max(box.left, clip.left),
            right: Math.min(box.right, clip.right),
            top: Math.max(box.top, clip.top),
            bottom: Math.min(box.bottom, clip.bottom),
          };
        }
        if (box.right - box.left < 1 || box.bottom - box.top < 1) continue;
        pieces.push({ text: text.slice(0, 40), box });
      }
      for (const piece of pieces) {
        const { box } = piece;
        if (
          box.left < itemRect.left - 1 ||
          box.right > itemRect.right + 1 ||
          box.top < itemRect.top - 1 ||
          box.bottom > itemRect.bottom + 1
        ) {
          result.escapes.push(piece.text);
        }
      }
      for (let a = 0; a < pieces.length; a += 1) {
        for (let b = a + 1; b < pieces.length; b += 1) {
          const first = pieces[a]!.box;
          const second = pieces[b]!.box;
          const width = Math.min(first.right, second.right) - Math.max(first.left, second.left);
          const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
          if (width > 1 && height > 1) {
            result.overlaps.push(`"${pieces[a]!.text}" x "${pieces[b]!.text}"`);
          }
        }
      }
    }
    const spread = Math.max(
      0,
      ...[...result.rows.values()].map((heights) => Math.max(...heights) - Math.min(...heights)),
    );
    return {
      items: result.items,
      overlaps: result.overlaps,
      escapes: result.escapes,
      rowHeightSpread: spread,
    };
  }, selector);
}

export async function expectCleanCards(page: Page, label: string, minItems = 1) {
  const geometry = await measureCards(page);
  expect(geometry.items, `${label}: cards drawn`).toBeGreaterThanOrEqual(minItems);
  expect(geometry.overlaps, `${label}: overlapping text`).toEqual([]);
  expect(geometry.escapes, `${label}: text outside its card`).toEqual([]);
  expect(
    geometry.rowHeightSpread,
    `${label}: cards of one row differ in height`,
  ).toBeLessThanOrEqual(1);
}
