import { useState } from 'react';
import { Button, Tag, Typography, type TableColumnsType } from 'antd';
import { PanelResizeHandle } from '../panels/PanelResizeHandle';
import {
  clampPanelHeight,
  panelBounds,
  PANEL_DEFAULT_RATIO,
  ratioToHeight,
} from '../panels/panel-model';
import { ListPagination, ListToolbar, ListView, useListView, usePagedItems } from './ListView';

type DemoItem = { id: number; name: string; kind: string; note: string };

const kinds = ['service', 'library', 'tool'];
const items: DemoItem[] = Array.from({ length: 37 }, (_, index) => ({
  id: index + 1,
  name: `mau-${String(index + 1).padStart(2, '0')}`,
  kind: kinds[index % kinds.length] ?? 'service',
  note: `Mục minh họa số ${index + 1}; dữ liệu giả, không đọc từ backend.`,
}));

const columns: TableColumnsType<DemoItem> = [
  { title: 'Tên', key: 'name', render: (_value, item) => <strong>{item.name}</strong> },
  { title: 'Loại', key: 'kind', width: 120, render: (_value, item) => <Tag>{item.kind}</Tag> },
  { title: 'Ghi chú', key: 'note', responsive: ['md'], render: (_value, item) => item.note },
];

/** Gallery demo of the shared list frame (all 3 modes x 4 sizes, paging, narrow fallback). */
export function ListViewDemo() {
  const list = useListView('gallery.list', { mode: 'grid', pageSize: 10 }, { url: false });
  const needle = list.state.search.trim().toLowerCase();
  const filtered = items.filter((item) => item.name.includes(needle) || item.kind.includes(needle));
  const paged = usePagedItems(filtered, list);

  return (
    <div className="dwp-gallery-example">
      <Typography.Title level={3}>ListView · 3 chế độ × 4 cỡ · phân trang</Typography.Title>
      <Typography.Text type="secondary">
        Thu hẹp cửa sổ xuống 768px trở xuống để thấy chế độ Chi tiết đổi sang Danh sách.
      </Typography.Text>
      <ListToolbar
        label="mẫu"
        search={{ value: list.state.search, onChange: list.setSearch, label: 'Tìm mẫu' }}
        onReset={list.reset}
        activeFilters={list.activeFilters}
        mode={list.state.mode}
        effectiveMode={list.mode}
        onModeChange={list.setMode}
        size={list.state.size}
        onSizeChange={list.setSize}
      />
      <ListView
        items={paged.items}
        getKey={(item) => item.id}
        mode={list.mode}
        size={list.state.size}
        label="Danh sách mẫu"
        columns={columns}
        renderRow={(item) => (
          <>
            <strong>{item.name}</strong>
            <Tag>{item.kind}</Tag>
            <Typography.Text type="secondary">{item.note}</Typography.Text>
          </>
        )}
        renderCard={(item) => (
          <>
            <strong>{item.name}</strong>
            <Tag>{item.kind}</Tag>
          </>
        )}
      />
      <ListPagination
        label="mẫu"
        total={filtered.length}
        page={paged.page}
        pageSize={list.state.pageSize}
        onPageChange={list.setPage}
        onPageSizeChange={list.setPageSize}
      />
    </div>
  );
}

/** Gallery demo of the bottom panel's resize handle (the real panel needs the backend). */
export function PanelResizeDemo() {
  // A 900px window: 836px of column, so the page keeps 320px of body above the sample panel.
  const column = 836;
  const bounds = panelBounds(column, 900);
  const initial = ratioToHeight(PANEL_DEFAULT_RATIO, column, bounds);
  const [height, setHeight] = useState(initial);
  const clamped = clampPanelHeight(height, bounds);
  return (
    <div className="dwp-gallery-example">
      <Typography.Title level={3}>PanelResizeHandle</Typography.Title>
      <Typography.Text type="secondary">
        Tay nắm có phím Lên/Xuống (Shift bước lớn), Home/End; nhấp đúp về chiều cao mặc định.
      </Typography.Text>
      <section
        id="gallery-panel-demo"
        className="dwp-bottom-panel"
        aria-label="Bảng mẫu"
        style={{ height: clamped }}
      >
        <PanelResizeHandle
          height={clamped}
          bounds={bounds}
          onChange={setHeight}
          onReset={() => setHeight(initial)}
          controls="gallery-panel-demo"
        />
        <div className="dwp-panel-body">
          <Typography.Text>Chiều cao hiện tại: {clamped}px</Typography.Text>{' '}
          <Button size="small" onClick={() => setHeight(initial)}>
            Mặc định
          </Button>
        </div>
      </section>
    </div>
  );
}
