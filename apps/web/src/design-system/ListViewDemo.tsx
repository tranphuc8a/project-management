import { useState } from 'react';
import { Button, Segmented, Tag, Typography, type TableColumnsType } from 'antd';
import { PanelResizeHandle } from '../panels/PanelResizeHandle';
import {
  clampPanelHeight,
  panelBounds,
  PANEL_DEFAULT_RATIO,
  ratioToHeight,
} from '../panels/panel-model';
import {
  ColumnManager,
  ListPagination,
  ListToolbar,
  ListView,
  LIST_SIZES,
  listSizeLabels,
  useListColumns,
  useListView,
  usePagedItems,
  type ListField,
  type ListSize,
} from './ListView';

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

const demoFields: ListField<DemoItem>[] = [
  {
    id: 'name',
    label: 'Tên',
    minTier: 1,
    priority: 5,
    required: true,
    role: 'primary',
    render: (item) => <strong>{item.name}</strong>,
  },
  {
    id: 'kind',
    label: 'Loại',
    minTier: 2,
    priority: 4,
    role: 'meta',
    width: 120,
    render: (item) => <Tag>{item.kind}</Tag>,
  },
  {
    id: 'note',
    label: 'Ghi chú',
    minTier: 3,
    priority: 2,
    role: 'block',
    width: 280,
    render: (item) => item.note,
  },
  {
    id: 'id',
    label: 'Mã',
    minTier: 4,
    priority: 1,
    role: 'fact',
    width: 80,
    render: (item) => `#${item.id}`,
  },
  {
    id: 'open',
    label: 'Thao tác',
    minTier: 1,
    priority: 5,
    required: true,
    role: 'actions',
    width: 110,
    render: (item) => (
      <Button size="small" aria-label={`Mở ${item.name}`}>
        Mở
      </Button>
    ),
  },
];

/** Gallery demo of the field registry: the size decides how many fields show; columns are managed. */
export function ListFieldsDemo() {
  const [size, setSize] = useState<ListSize>('normal');
  const columns = useListColumns('gallery.fields', demoFields, size);
  return (
    <div className="dwp-gallery-example">
      <Typography.Title level={3}>Registry trường · 4 tầng thông tin · chọn cột</Typography.Title>
      <Typography.Text type="secondary">
        Cỡ càng lớn càng hiện nhiều trường (tầng tích lũy); ở dạng bảng, hộp bên phải chọn cột, đổi
        thứ tự bằng nút ↑/↓ và lưu bền.
      </Typography.Text>
      <Segmented<ListSize>
        aria-label="Cỡ của ví dụ registry"
        value={size}
        options={LIST_SIZES.map((value) => ({ value, label: listSizeLabels[value] }))}
        onChange={setSize}
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--dwp-space-4)' }}>
        <div style={{ flex: '1 1 360px', minWidth: 0 }}>
          <ListView
            items={items.slice(0, 4)}
            getKey={(item) => item.id}
            mode="detail"
            size={size}
            label="Bảng registry mẫu"
            fields={columns}
          />
        </div>
        <div style={{ flex: '0 1 320px' }}>
          <ColumnManager columns={columns} />
        </div>
      </div>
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
