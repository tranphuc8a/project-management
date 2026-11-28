import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ColumnManager,
  ListView,
  useListColumns,
  type ListField,
  type ListSize,
  type ViewMode,
} from '../../src/design-system';
import { Page, PageActions, PageSummary, PageTray } from '../../src/design-system/layout';
import { cleanup, click, keydown, mount } from './render-helpers';

type Row = { id: string; name: string };
const rows: Row[] = [
  { id: 'a', name: 'alpha' },
  { id: 'b', name: 'beta' },
];

const registry: ListField<Row>[] = [
  {
    id: 'name',
    label: 'Tên',
    minTier: 1,
    priority: 5,
    required: true,
    role: 'primary',
    render: (r) => r.name,
  },
  { id: 'stack', label: 'Stack', minTier: 2, priority: 3, role: 'meta', render: () => 'ts' },
  { id: 'tags', label: 'Tag', minTier: 2, priority: 3, role: 'meta', render: () => 'web' },
  { id: 'path', label: 'Đường dẫn', minTier: 3, priority: 2, role: 'block', render: () => '/p' },
  { id: 'notes', label: 'Ghi chú', minTier: 4, priority: 1, role: 'fact', render: () => 'n' },
  {
    id: 'actions',
    label: 'Thao tác',
    minTier: 1,
    priority: 5,
    required: true,
    role: 'actions',
    render: () => 'run',
  },
];

function Harness({
  size,
  mode,
  manager = false,
}: {
  size: ListSize;
  mode: ViewMode;
  manager?: boolean;
}) {
  const columns = useListColumns('t', registry, size);
  return (
    <>
      {manager ? <ColumnManager columns={columns} /> : null}
      <ListView
        items={rows}
        getKey={(row) => row.id}
        mode={mode}
        size={size}
        label="Mẫu"
        fields={columns}
      />
    </>
  );
}

const first = (container: HTMLElement, selector: string) =>
  container.querySelector(selector) as HTMLElement;
const fieldIds = (scope: ParentNode) =>
  [...scope.querySelectorAll('[data-field]')].map((node) => node.getAttribute('data-field'));
const headers = (container: HTMLElement) =>
  [...container.querySelectorAll('thead th')].map((th) => th.textContent?.trim());

// jsdom does not implement getComputedStyle(element, pseudoElement), which antd's Table asks for.
const computedStyle = window.getComputedStyle.bind(window);

beforeEach(() => {
  window.getComputedStyle = ((element: Element) =>
    computedStyle(element)) as typeof window.getComputedStyle;
  window.localStorage.clear();
  window.matchMedia ??= ((media: string) => ({
    matches: false,
    media,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  window.getComputedStyle = computedStyle;
});

describe('density changes the amount of information (cards and rows)', () => {
  const expected: Record<ListSize, string[]> = {
    small: ['name', 'actions'],
    normal: ['name', 'stack', 'tags', 'actions'],
    large: ['name', 'stack', 'tags', 'path', 'actions'],
    huge: ['name', 'stack', 'tags', 'path', 'notes', 'actions'],
  };
  it.each(['grid', 'list'] as const)('%s: only the fields of the tier are in the DOM', (mode) => {
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      const { container, unmount } = mount(<Harness size={size} mode={mode} />);
      const item = first(container, 'li');
      // DOM order follows the roles: identity, meta, blocks, facts, actions.
      expect(fieldIds(item).slice().sort()).toEqual(expected[size].slice().sort());
      unmount();
    }
  });

  it('small shows at most four fields per item', () => {
    const { container } = mount(<Harness size="small" mode="grid" />);
    expect(fieldIds(first(container, 'li')).length).toBeLessThanOrEqual(4);
  });
});

describe('table columns', () => {
  it('follow the tier until customised', () => {
    const small = mount(<Harness size="small" mode="detail" />);
    expect(headers(small.container)).toEqual(['Tên', 'Thao tác']);
    small.unmount();
    const huge = mount(<Harness size="huge" mode="detail" />);
    expect(headers(huge.container)).toEqual([
      'Tên',
      'Stack',
      'Tag',
      'Đường dẫn',
      'Ghi chú',
      'Thao tác',
    ]);
  });

  it('every cell is tagged with its field', () => {
    const { container } = mount(<Harness size="normal" mode="detail" />);
    expect(fieldIds(first(container, 'tbody tr.ant-table-row'))).toEqual([
      'name',
      'stack',
      'tags',
      'actions',
    ]);
  });
});

describe('ColumnManager', () => {
  const button = (container: HTMLElement, name: string) =>
    [...container.querySelectorAll('button')].find(
      (item) => item.getAttribute('aria-label') === name,
    ) as HTMLButtonElement;

  it('hides a column, keeps required ones locked and remembers the choice', () => {
    const first1 = mount(<Harness size="normal" mode="detail" manager />);
    const checkboxes = [
      ...first1.container.querySelectorAll<HTMLInputElement>('.dwp-cols input[type=checkbox]'),
    ];
    expect(checkboxes.map((item) => item.disabled)).toEqual([
      true,
      false,
      false,
      false,
      false,
      true,
    ]);
    click(checkboxes[1]!); // Stack
    expect(headers(first1.container)).toEqual(['Tên', 'Tag', 'Thao tác']);
    expect(JSON.parse(window.localStorage.getItem('dwp.list.t.cols.v1') ?? '{}')).toMatchObject({
      custom: true,
      hidden: expect.arrayContaining(['stack', 'path', 'notes']),
    });
    first1.unmount();
    // A reload (new mount) keeps it, even at another size.
    const again = mount(<Harness size="huge" mode="detail" />);
    expect(headers(again.container)).toEqual(['Tên', 'Tag', 'Thao tác']);
  });

  it('moves columns with the up/down buttons (named with the new position) and Alt+arrows', () => {
    const { container } = mount(<Harness size="normal" mode="detail" manager />);
    expect(headers(container)).toEqual(['Tên', 'Stack', 'Tag', 'Thao tác']);
    click(button(container, 'Chuyển cột Tag lên vị trí 2'));
    expect(headers(container)).toEqual(['Tên', 'Tag', 'Stack', 'Thao tác']);
    const status = first(container, '.dwp-cols [role=status]');
    expect(status.textContent).toContain('Cột Tag ở vị trí 2 trên 6');

    // Keyboard: Alt+ArrowDown on the focused row's checkbox moves it down.
    const row = first(container, '[data-column="tags"]');
    keydown(row.querySelector('input')!, 'ArrowDown', { altKey: true });
    expect(headers(container)).toEqual(['Tên', 'Stack', 'Tag', 'Thao tác']);

    // The first column cannot go further up: the button is aria-disabled, not removed from Tab.
    const topUp = button(container, 'Chuyển cột Tên lên vị trí 1');
    expect(topUp.getAttribute('aria-disabled')).toBe('true');
    click(topUp);
    expect(headers(container)[0]).toBe('Tên');
  });

  it('"Đặt lại theo cỡ" restores the columns of the size and forgets the choice', () => {
    const { container } = mount(<Harness size="normal" mode="detail" manager />);
    const reset = [...container.querySelectorAll('button')].find((item) =>
      item.textContent?.includes('Đặt lại theo cỡ'),
    )!;
    expect(reset.disabled).toBe(true);
    click(button(container, 'Chuyển cột Tag lên vị trí 2'));
    expect(reset.disabled).toBe(false);
    click(reset);
    expect(headers(container)).toEqual(['Tên', 'Stack', 'Tag', 'Thao tác']);
    expect(window.localStorage.getItem('dwp.list.t.cols.v1')).toBeNull();
  });

  it('does not break when storage throws', () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error('quota');
    };
    try {
      const { container } = mount(<Harness size="normal" mode="detail" manager />);
      click(button(container, 'Chuyển cột Tag lên vị trí 2'));
      expect(headers(container)).toEqual(['Tên', 'Tag', 'Stack', 'Thao tác']);
    } finally {
      Storage.prototype.setItem = original;
    }
  });
});

describe('Page slots (PageTray / PageSummary / PageActions)', () => {
  function Screen() {
    return (
      <>
        <PageActions>
          <button type="button">Hành động</button>
        </PageActions>
        <PageSummary>
          <span>3 mục</span>
        </PageSummary>
        <PageTray label="Công cụ mẫu" count={2} stateKey="slots-test">
          <input aria-label="Tìm" />
        </PageTray>
        <p>nội dung</p>
      </>
    );
  }

  it('portals the tray, summary and actions of a screen into the page bar and tray', () => {
    const { container } = mount(
      <Page title="Trang">
        <Screen />
      </Page>,
    );
    expect(first(container, '.dwp-tray [role=toolbar]').getAttribute('aria-label')).toBe(
      'Công cụ mẫu',
    );
    expect(first(container, '.dwp-tray input')).toBeTruthy();
    expect(first(container, '.dwp-page-bar-actions').textContent).toContain('Hành động');
    expect(first(container, '.dwp-page-summary').textContent).toBe('3 mục');
    expect(first(container, '.dwp-tools-toggle').textContent).toContain('2');
    // The slots are not in the page body.
    expect(first(container, '.dwp-page-body').textContent).toBe('nội dung');
  });

  it('removes the tray and its button when the screen unmounts', () => {
    function Wrapper({ show }: { show: boolean }) {
      return <Page title="Trang">{show ? <Screen /> : <p>khác</p>}</Page>;
    }
    const { container, root } = mount(<Wrapper show />);
    expect(first(container, '.dwp-tools-toggle')).toBeTruthy();
    act(() => root.render(<Wrapper show={false} />));
    expect(container.querySelector('.dwp-tools-toggle')).toBeNull();
    expect(container.querySelector('.dwp-tray')).toBeNull();
    expect(first(container, '.dwp-page-summary .dwp-slot').textContent).toBe('');
  });
});
