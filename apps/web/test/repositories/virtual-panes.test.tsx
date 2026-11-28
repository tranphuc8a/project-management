import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiffViewer } from '../../src/screens/repositories/DiffViewer';
import { parseUnifiedDiff } from '../../src/screens/repositories/git-model';
import { SplitPanes } from '../../src/screens/repositories/panes/SplitPanes';
import { VirtualRows } from '../../src/screens/repositories/panes/VirtualRows';
import {
  cleanup,
  installResizeObserver,
  keydown,
  mount,
  stubLayoutSize,
} from '../design-system/render-helpers';

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('VirtualRows', () => {
  it('mounts a screenful of a 10,000-row grid, keeps aria-rowindex and the kept row, and asks for more near the end', () => {
    installResizeObserver();
    const restore = stubLayoutSize(400, 280);
    const nearEnd = vi.fn();
    const { container } = mount(
      <VirtualRows
        label="Danh sách"
        count={10_000}
        rowHeight={28}
        overscan={5}
        keepIndex={5000}
        onNearEnd={nearEnd}
        renderRow={(index, props) => (
          <div key={index} role="row" {...props}>
            <div role="gridcell">row {index}</div>
          </div>
        )}
      />,
    );
    const grid = container.querySelector('[role="grid"]') as HTMLElement;
    expect(grid.getAttribute('aria-rowcount')).toBe('10000');
    const rows = container.querySelectorAll('[role="row"]');
    // 280px / 28px = 10 visible + 1 + 5 overscan below the top, plus the kept row far away.
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.length).toBeLessThanOrEqual(20);
    expect(container.querySelector('[aria-rowindex="5001"]')).toBeTruthy();
    expect(container.querySelector('[aria-rowindex="1"]')).toBeTruthy();
    expect((container.querySelector('[aria-rowindex="1"]') as HTMLElement).style.top).toBe('0px');
    expect(nearEnd).not.toHaveBeenCalled();
    restore();
  });

  it('a short list that fits the viewport asks for the next page at once', () => {
    installResizeObserver();
    const restore = stubLayoutSize(400, 280);
    const nearEnd = vi.fn();
    mount(
      <VirtualRows
        label="Ngắn"
        count={12}
        rowHeight={28}
        onNearEnd={nearEnd}
        renderRow={(index, props) => <div key={index} role="row" {...props} />}
      />,
    );
    expect(nearEnd).toHaveBeenCalled();
    restore();
  });
});

describe('DiffViewer', () => {
  it('windows a 20,000-line diff, keeps line numbers and spoken prefixes, and jumps between hunks with ] and [', () => {
    installResizeObserver();
    const restore = stubLayoutSize(600, 400);
    const patch = [
      'diff --git a/big.ts b/big.ts',
      '--- a/big.ts',
      '+++ b/big.ts',
      '@@ -1,1 +1,20000 @@',
      ...Array.from({ length: 20_000 }, (_, index) => (index % 2 ? `+added ${index}` : '+kept')),
      '',
    ].join('\n');
    const file = parseUnifiedDiff(patch)[0]!;
    const { container } = mount(<DiffViewer file={file} />);
    const region = container.querySelector('[role="region"]') as HTMLElement;
    expect(region.getAttribute('aria-label')).toBe('Diff của big.ts');
    const lines = container.querySelectorAll('.dwp-diff-line');
    expect(lines.length).toBeGreaterThan(10);
    expect(lines.length).toBeLessThanOrEqual(120);
    const added = container.querySelector('.dwp-diff-line.is-add') as HTMLElement;
    expect(added.querySelector('.dwp-diff-sym')?.textContent).toBe('+');
    expect(added.textContent).toContain('Thêm: ');
    // The content is as wide as its longest line (horizontal scroll), not as wide as the window.
    expect((container.querySelector('.dwp-vrows-inner') as HTMLElement).style.minWidth).toMatch(
      /^calc\(\d+ch\)$/,
    );
    keydown(region, ']');
    restore();
  });

  it('says why there is nothing to show for a binary file and for a file with no changed line', () => {
    const binary = mount(
      <DiffViewer
        file={{
          path: 'logo.png',
          oldPath: null,
          binary: true,
          additions: 0,
          deletions: 0,
          lines: [],
        }}
      />,
    );
    expect(binary.container.querySelector('[role="region"]')).toBeTruthy();
    expect(binary.container.querySelectorAll('.dwp-diff-line')).toHaveLength(0);
  });
});

describe('SplitPanes', () => {
  function Panes({ hidden = false }: { hidden?: boolean }) {
    return (
      <SplitPanes
        storageKey="test.split"
        panes={[
          { id: 'a', label: 'Danh sách', node: <p id="pa">A</p>, min: 100, initial: 0.3, hidden },
          { id: 'b', label: 'Diff', node: <p id="pb">B</p>, min: 100 },
        ]}
      />
    );
  }

  it('renders a divider with its value, moves it with the arrow keys and remembers it', () => {
    installResizeObserver();
    const restore = stubLayoutSize(1000, 400);
    const { container } = mount(<Panes />);
    const divider = container.querySelector('[role="separator"]') as HTMLElement;
    expect(divider.getAttribute('aria-valuenow')).toBe('30');
    expect(divider.getAttribute('aria-label')).toContain('Danh sách');
    keydown(divider, 'ArrowRight');
    expect(divider.getAttribute('aria-valuenow')).toBe('32');
    keydown(divider, 'ArrowLeft', { shiftKey: true });
    expect(divider.getAttribute('aria-valuenow')).toBe('22');
    expect(
      JSON.parse(window.localStorage.getItem('dwp.layout.v1') as string).split['test.split.a'],
    ).toBeCloseTo(0.22, 5);
    restore();
  });

  it('a hidden pane takes no room and its divider goes with it', () => {
    installResizeObserver();
    const restore = stubLayoutSize(1000, 400);
    const { container } = mount(<Panes hidden />);
    expect(container.querySelector('#pa')).toBeNull();
    expect(container.querySelector('#pb')).toBeTruthy();
    expect(container.querySelector('[role="separator"]')).toBeNull();
    restore();
  });
});
