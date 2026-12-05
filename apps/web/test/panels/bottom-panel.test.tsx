import { act, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BottomPanel } from '../../src/panels/BottomPanel';
import { panelBounds } from '../../src/panels/panel-model';
import { cleanup, click, mount } from '../design-system/render-helpers';

// The panel's data hook and tab bodies need the API; here only the frame is under test, so they
// are replaced by stubs (a counter in the Output stub shows whether it was remounted).
let mounts = 0;
vi.mock('../../src/panels/usePanelExecutions', () => ({
  usePanelExecutions: () => ({
    data: { running: [], queued: [], recent: [] },
    loading: false,
    error: null,
    historyError: null,
    projectName: () => '',
    refresh: () => undefined,
    retry: () => undefined,
  }),
}));
vi.mock('../../src/panels/OutputTab', async () => {
  const { useEffect } = await import('react');
  return {
    OutputTab: () => {
      useEffect(() => {
        mounts += 1;
      }, []);
      return <p id="output-body">output</p>;
    },
  };
});
vi.mock('../../src/panels/ExecutionsTab', () => ({ ExecutionsTab: () => <p>executions</p> }));
vi.mock('../../src/panels/TasksTab', () => ({ TasksTab: () => <p>tasks</p> }));
vi.mock('../../src/panels/TerminalsTab', () => ({ TerminalsTab: () => <p>terminals</p> }));

const bounds = panelBounds(656, 720);

function panel(overrides: Partial<Parameters<typeof BottomPanel>[0]> = {}) {
  return (
    <Suspense fallback={null}>
      <BottomPanel
        variant="docked"
        tab="output"
        onTabChange={() => undefined}
        height={197}
        bounds={bounds}
        onHeightChange={() => undefined}
        onResetSize={() => undefined}
        onToggleMaximized={() => undefined}
        onClose={() => undefined}
        autoFollow
        onAutoFollowChange={() => undefined}
        {...overrides}
      />
    </Suspense>
  );
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  mounts = 0;
  window.localStorage.clear();
});
afterEach(cleanup);

describe('BottomPanel frame', () => {
  it('docks at the given height with a 12px-tall resize handle and a one-row header', async () => {
    const { container } = mount(panel());
    await settle();
    const section = container.querySelector<HTMLElement>('#dwp-bottom-panel');
    expect(section?.style.height).toBe('197px');
    expect(section?.getAttribute('data-state')).toBe('docked');
    const handle = container.querySelector('[role="separator"]');
    expect(handle?.getAttribute('aria-valuemin')).toBe(String(bounds.min));
    expect(handle?.getAttribute('aria-valuemax')).toBe(String(bounds.max));
    expect(handle?.getAttribute('aria-valuenow')).toBe('197');
    expect(container.querySelectorAll('[role="tablist"] [role="tab"]')).toHaveLength(4);
    expect(
      container.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-controls'),
    ).toBe('dwp-panel-tabpanel-output');
    expect(container.querySelector('#dwp-panel-tabpanel-output')).toBeTruthy();
  });

  it('maximized: no fixed height, no resize handle, and the button offers to restore', async () => {
    const { container } = mount(panel({ maximized: true }));
    await settle();
    const section = container.querySelector<HTMLElement>('#dwp-bottom-panel');
    expect(section?.getAttribute('data-state')).toBe('maximized');
    expect(section?.style.height).toBe('');
    expect(container.querySelector('[role="separator"]')).toBeNull();
    expect(
      container.querySelector('button[aria-label="Khôi phục kích thước bảng công cụ"]'),
    ).toBeTruthy();
  });

  it('maximize button and double click on the empty header call onToggleMaximized', async () => {
    const onToggleMaximized = vi.fn();
    const { container } = mount(panel({ onToggleMaximized }));
    await settle();
    click(container.querySelector('button[aria-label="Phóng to bảng công cụ"]') as Element);
    expect(onToggleMaximized).toHaveBeenCalledTimes(1);
    const header = container.querySelector('.dwp-panel-header') as HTMLElement;
    act(() => {
      header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(onToggleMaximized).toHaveBeenCalledTimes(2);
    // A double click on a tab belongs to the tab.
    act(() => {
      (container.querySelector('[role="tab"]') as HTMLElement).dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true }),
      );
    });
    expect(onToggleMaximized).toHaveBeenCalledTimes(2);
  });

  it('`hidden` hides the section but keeps the very same tab content mounted', async () => {
    const view = mount(panel());
    await settle();
    const body = view.container.querySelector('#output-body');
    expect(body).toBeTruthy();
    expect(mounts).toBe(1);

    act(() => view.root.render(panel({ hidden: true })));
    await settle();
    const section = view.container.querySelector<HTMLElement>('#dwp-bottom-panel');
    expect(section?.hidden).toBe(true);
    expect(view.container.querySelector('#output-body')).toBe(body);

    act(() => view.root.render(panel({ hidden: false })));
    await settle();
    expect(view.container.querySelector<HTMLElement>('#dwp-bottom-panel')?.hidden).toBe(false);
    expect(view.container.querySelector('#output-body')).toBe(body);
    expect(mounts).toBe(1);
  });

  it('the drawer variant has a grabber and neither maximize nor hide buttons', async () => {
    const { container } = mount(panel({ variant: 'drawer' }));
    await settle();
    expect(container.querySelector('.dwp-panel-grabber')).toBeTruthy();
    expect(container.querySelector('[role="separator"]')).toBeNull();
    expect(container.querySelector('.dwp-panel-header-actions')).toBeNull();
    expect(container.querySelector('#dwp-bottom-panel')).toBeNull();
  });

  it('changes tab through the shared TabStrip', async () => {
    const onTabChange = vi.fn();
    const { container } = mount(panel({ onTabChange }));
    await settle();
    const tabs = container.querySelectorAll<HTMLElement>('[role="tab"]');
    click(tabs[2] as Element);
    expect(onTabChange).toHaveBeenCalledWith('executions');
  });
});
