import { act, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListRegion } from '../../src/design-system';
import {
  MasterDetail,
  Page,
  Panel,
  TabStrip,
  useContainerSize,
  usePageKind,
  useSplitRatio,
  useTrayState,
  useWindowedList,
} from '../../src/design-system/layout';
import { LAYOUT_PREFS_KEY } from '../../src/design-system/layout/page-model';
import {
  cleanup,
  click,
  installResizeObserver,
  keydown,
  mount,
  stubLayoutSize,
} from './render-helpers';

const query = <T extends Element = HTMLElement>(root: ParentNode, selector: string) =>
  root.querySelector(selector) as T;

beforeEach(() => {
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
  vi.unstubAllGlobals();
});

describe('Page', () => {
  it('renders one h1, the skip-link target and a padded content wrapper for a flow page', () => {
    const { container } = mount(
      <Page title="Dự án" description="Mô tả" summary="3 project">
        <p id="child">nội dung</p>
      </Page>,
    );
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(query(container, 'h1').textContent).toBe('Dự án');
    const body = query(container, '#main-content');
    expect(body.getAttribute('data-kind')).toBe('flow');
    // Text only: the scroll area itself is the keyboard stop (axe scrollable-region-focusable).
    expect(body.getAttribute('tabindex')).toBe('0');
    expect(query(body, '.dwp-page-content #child')).toBeTruthy();
    // The description is a hint button plus a text that describes the heading, not a line.
    expect(query(container, '[aria-label="Mô tả trang"]')).toBeTruthy();
    const describedBy = query(container, 'h1').getAttribute('aria-describedby') ?? '';
    expect(container.querySelector(`[id="${describedBy}"]`)?.textContent).toBe('Mô tả');
  });

  it('keeps the scroll area out of the Tab order when its content has a focusable control', () => {
    const { container } = mount(
      <Page title="Projects">
        <button>Mở</button>
      </Page>,
    );
    expect(query(container, '#main-content').getAttribute('tabindex')).toBe('-1');
  });

  it('hands the whole body to the children of a workbench page', () => {
    const { container } = mount(
      <Page kind="workbench" title="Terminals">
        <div id="pane">pane</div>
      </Page>,
    );
    const body = query(container, '#main-content');
    expect(body.getAttribute('data-kind')).toBe('workbench');
    expect(query(body, '.dwp-page-content')).toBeNull();
    expect(query(body, '#pane')).toBeTruthy();
  });

  it('has no bar without bar, and no id when nested', () => {
    const { container } = mount(
      <Page title="x" bar={false} bodyId={null}>
        hi
      </Page>,
    );
    expect(query(container, 'h1')).toBeNull();
    expect(query(container, '#main-content')).toBeNull();
    expect(query(container, '.dwp-page-body')).toBeTruthy();
  });

  it('lets a screen switch the page to workbench while it is mounted', () => {
    function Screen() {
      usePageKind('workbench');
      return <span id="screen">screen</span>;
    }
    function Host() {
      const [show, setShow] = useState(true);
      return (
        <>
          <button id="toggle" onClick={() => setShow((value) => !value)}>
            toggle
          </button>
          <Page title="Repositories">{show ? <Screen /> : <span>list</span>}</Page>
        </>
      );
    }
    const { container } = mount(<Host />);
    expect(query(container, '#main-content').getAttribute('data-kind')).toBe('workbench');
    click(query(container, '#toggle'));
    expect(query(container, '#main-content').getAttribute('data-kind')).toBe('flow');
  });

  it('toggles the tray from the tools button and remembers it per key', () => {
    const { container } = mount(
      <Page title="Projects" tray={<input aria-label="Tìm" />} trayKey="projects" trayCount={2}>
        x
      </Page>,
    );
    const button = query<HTMLButtonElement>(container, '.dwp-tools-toggle');
    expect(button.textContent).toContain('Công cụ (2)');
    // jsdom's window is 1024px wide: below 1280 the tray starts closed.
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(query(container, '.dwp-tray-clip').hasAttribute('inert')).toBe(true);
    click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(query(container, '.dwp-tray-clip').hasAttribute('inert')).toBe(false);
    expect(query(container, '[role="toolbar"]').getAttribute('aria-label')).toBe(
      'Công cụ của trang',
    );
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_PREFS_KEY) ?? '{}').tray).toEqual({
      projects: true,
    });
    keydown(window.document.body, 'L', { ctrlKey: true, shiftKey: true });
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('reports the height of the open tools row to the shell, and 0 when it closes', () => {
    stubLayoutSize(800, 37);
    const reserve = vi.fn();
    const { container } = mount(
      <Page
        title="Projects"
        tray={<input aria-label="Tìm" />}
        trayKey="reserve"
        onTrayReserveChange={reserve}
      >
        x
      </Page>,
    );
    // Closed at jsdom's 1024px: the tray takes nothing.
    expect(reserve).toHaveBeenLastCalledWith(0);
    const button = query<HTMLButtonElement>(container, '.dwp-tools-toggle');
    click(button);
    expect(reserve).toHaveBeenLastCalledWith(37);
    click(button);
    expect(reserve).toHaveBeenLastCalledWith(0);
  });

  it('reports no reserve for a page without a tray', () => {
    const reserve = vi.fn();
    mount(
      <Page title="Settings" onTrayReserveChange={reserve}>
        x
      </Page>,
    );
    expect(reserve).toHaveBeenLastCalledWith(0);
  });

  it('shows no tools button when the page has no tray', () => {
    const { container } = mount(<Page title="Settings">x</Page>);
    expect(query(container, '.dwp-tools-toggle')).toBeNull();
    expect(query(container, '.dwp-tray')).toBeNull();
  });
});

describe('ListRegion', () => {
  it('is a tab stop only when it holds nothing focusable (axe scrollable-region-focusable)', () => {
    const text = mount(<ListRegion>Chưa có execution nào</ListRegion>);
    expect(query(text.container, '.dwp-region-scroll').getAttribute('tabindex')).toBe('0');
    cleanup();
    const rows = mount(
      <ListRegion>
        <a href="#a">alpha</a>
      </ListRegion>,
    );
    expect(query(rows.container, '.dwp-region-scroll').getAttribute('tabindex')).toBe('-1');
  });
});

describe('Panel', () => {
  it('names the section by its heading and renders actions', () => {
    const { container } = mount(
      <Panel title="Output" headingLevel={3} actions={<button>Xóa</button>}>
        nội dung
      </Panel>,
    );
    const section = query(container, 'section');
    const heading = query(container, 'h3');
    expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(section.getAttribute('data-variant')).toBe('plain');
    expect(query(container, '.dwp-panel-actions button').textContent).toBe('Xóa');
  });

  it('has no label and no header without a title', () => {
    const { container } = mount(<Panel variant="card">chỉ nội dung</Panel>);
    expect(query(container, 'section').hasAttribute('aria-labelledby')).toBe(false);
    expect(query(container, '.dwp-panel-head')).toBeNull();
    expect(query(container, 'section').getAttribute('data-variant')).toBe('card');
  });
});

describe('TabStrip', () => {
  const tabs = [
    { key: 'a', label: 'A', render: () => <span id="panel-a">pa</span> },
    { key: 'b', label: 'B', disabled: true, render: () => <span id="panel-b">pb</span> },
    { key: 'c', label: 'C', badge: 2, render: () => <span id="panel-c">pc</span> },
  ];

  function Host({ initial = 'a' }: { initial?: string }) {
    const [active, setActive] = useState(initial);
    return <TabStrip tabs={tabs} active={active} onChange={setActive} label="Ví dụ" idPrefix="t" />;
  }

  it('is a labelled tablist with roving tabindex and linked panels', () => {
    const { container } = mount(<Host />);
    expect(query(container, '[role="tablist"]').getAttribute('aria-label')).toBe('Ví dụ');
    const [a, b, c] = Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]'));
    expect(a?.getAttribute('aria-selected')).toBe('true');
    expect(a?.tabIndex).toBe(0);
    expect(c?.tabIndex).toBe(-1);
    expect(b?.hasAttribute('disabled')).toBe(true);
    expect(c?.textContent).toBe('C2');
    expect(a?.getAttribute('aria-controls')).toBe('t-panel-a');
    expect(query(container, '#t-panel-a').getAttribute('aria-labelledby')).toBe('t-a');
  });

  it('moves with the arrow keys, skips disabled tabs and wraps around', () => {
    const { container } = mount(<Host />);
    const tab = (key: string) => query<HTMLElement>(container, `#t-${key}`);
    keydown(tab('a'), 'ArrowRight');
    expect(tab('c').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('c'));
    keydown(tab('c'), 'ArrowRight');
    expect(tab('a').getAttribute('aria-selected')).toBe('true');
    keydown(tab('a'), 'End');
    expect(tab('c').getAttribute('aria-selected')).toBe('true');
    keydown(tab('c'), 'Home');
    expect(tab('a').getAttribute('aria-selected')).toBe('true');
  });

  it('keeps a visited panel mounted but hidden', () => {
    const { container } = mount(<Host />);
    expect(query(container, '#panel-c')).toBeNull();
    click(query(container, '#t-c'));
    expect(query(container, '#t-panel-c').hasAttribute('hidden')).toBe(false);
    expect(query(container, '#t-panel-a').hasAttribute('hidden')).toBe(true);
    expect(query(container, '#panel-a')).toBeTruthy();
  });

  it('can be a strip without panels', () => {
    const { container } = mount(
      <TabStrip
        tabs={[
          { key: 'x', label: 'X' },
          { key: 'y', label: 'Y' },
        ]}
        active="x"
        onChange={() => undefined}
        label="Dải"
      />,
    );
    expect(container.querySelectorAll('[role="tabpanel"]')).toHaveLength(0);
    expect(query(container, '[role="tab"]').hasAttribute('aria-controls')).toBe(false);
  });
});

describe('useContainerSize', () => {
  it('reads the element size and follows ResizeObserver updates with the tier', () => {
    const observer = installResizeObserver();
    const restore = stubLayoutSize(700, 300);
    function Probe() {
      const ref = useRef<HTMLDivElement>(null);
      const size = useContainerSize(ref);
      return (
        <div ref={ref} id="probe">
          {size.width}x{size.height}:{size.tier}
        </div>
      );
    }
    const { container } = mount(<Probe />);
    expect(query(container, '#probe').textContent).toBe('700x300:narrow');
    observer.resize(1250, 410);
    expect(query(container, '#probe').textContent).toBe('1250x410:wide');
    observer.resize(500, 410);
    expect(query(container, '#probe').textContent).toBe('500x410:xs');
    restore();
    observer.restore();
  });
});

describe('useWindowedList', () => {
  it('mounts only the visible rows of a long list and follows the scroll position', () => {
    const observer = installResizeObserver();
    const restore = stubLayoutSize(400, 280);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    function List() {
      const ref = useRef<HTMLDivElement>(null);
      const list = useWindowedList({
        containerRef: ref,
        count: 10_000,
        rowHeight: 28,
        overscan: 5,
      });
      return (
        <div ref={ref} id="scroller">
          <div id="total" style={{ height: list.totalHeight }}>
            <div id="rows" data-offset={list.offsetTop}>
              {Array.from({ length: list.end - list.start }, (_, offset) => (
                <div key={list.start + offset} data-row={list.start + offset} />
              ))}
            </div>
          </div>
        </div>
      );
    }
    const { container } = mount(<List />);
    const rowCount = () => container.querySelectorAll('[data-row]').length;
    expect(rowCount()).toBe(16);
    expect(query(container, '#total').style.height).toBe('280000px');
    expect(query(container, '[data-row]').getAttribute('data-row')).toBe('0');

    const scroller = query(container, '#scroller');
    act(() => {
      scroller.scrollTop = 28 * 5000;
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(rowCount()).toBeLessThan(30);
    expect(query(container, '[data-row]').getAttribute('data-row')).toBe('4995');
    expect(query(container, '#rows').getAttribute('data-offset')).toBe(String(4995 * 28));
    restore();
    observer.restore();
  });
});

describe('layout preference hooks', () => {
  it('useTrayState follows the stored value and falls back to the viewport default', () => {
    window.localStorage.setItem(
      LAYOUT_PREFS_KEY,
      JSON.stringify({ tray: { files: true }, split: {} }),
    );
    function Probe({ id }: { id: string }) {
      const [open, setOpen] = useTrayState(id);
      return (
        <button id="t" onClick={() => setOpen((value) => !value)}>
          {String(open)}
        </button>
      );
    }
    const stored = mount(<Probe id="files" />);
    expect(query(stored.container, '#t').textContent).toBe('true');
    const fresh = mount(<Probe id="ports" />);
    expect(query(fresh.container, '#t').textContent).toBe('false');
    click(query(fresh.container, '#t'));
    expect(query(fresh.container, '#t').textContent).toBe('true');
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_PREFS_KEY) ?? '{}').tray).toEqual({
      files: true,
      ports: true,
    });
  });

  it('useSplitRatio starts empty, clamps and persists', () => {
    function Probe() {
      const [ratio, setRatio] = useSplitRatio('git');
      return (
        <button id="s" onClick={() => setRatio(5)}>
          {String(ratio)}
        </button>
      );
    }
    const { container } = mount(<Probe />);
    expect(query(container, '#s').textContent).toBe('null');
    click(query(container, '#s'));
    expect(query(container, '#s').textContent).toBe('0.9');
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_PREFS_KEY) ?? '{}').split).toEqual({
      git: 0.9,
    });
  });
});

describe('MasterDetail', () => {
  it('renders both panes in a splitter, each as a labelled region', () => {
    const observer = installResizeObserver();
    const restore = stubLayoutSize(1000, 400);
    const { container } = mount(
      <MasterDetail
        storageKey="test"
        masterLabel="Danh sách"
        detailLabel="Chi tiết"
        master={<span id="m">m</span>}
        detail={<span id="d">d</span>}
      />,
    );
    expect(query(container, '.ant-splitter')).toBeTruthy();
    expect(query(container, '[aria-label="Danh sách"] #m')).toBeTruthy();
    expect(query(container, '[aria-label="Chi tiết"] #d')).toBeTruthy();
    expect(query(container, '.dwp-master-detail').getAttribute('data-orientation')).toBe(
      'horizontal',
    );
    restore();
    observer.restore();
  });

  it('stacks the panes when the container is narrower than the threshold', () => {
    const observer = installResizeObserver();
    const restore = stubLayoutSize(500, 400);
    const { container } = mount(
      <MasterDetail storageKey="test" master={<span>m</span>} detail={<span>d</span>} />,
    );
    expect(query(container, '.dwp-master-detail').getAttribute('data-orientation')).toBe(
      'vertical',
    );
    restore();
    observer.restore();
  });
});
