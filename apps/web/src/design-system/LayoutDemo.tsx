import { useRef, useState } from 'react';
import { Button, Input, Typography } from 'antd';
import { MasterDetail, Page, Panel, TabStrip, useWindowedList } from './layout';
import './layout/layout-demo.css';

const DEMO_ROWS = 10_000;
const DEMO_ROW_HEIGHT = 28;
const DEMO_TABS = ['Thay đổi', 'Lịch sử', 'Nhánh', 'Stash', 'Xung đột', 'Nâng cao'];

function WindowedDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const list = useWindowedList({ containerRef: ref, count: DEMO_ROWS, rowHeight: DEMO_ROW_HEIGHT });
  return (
    <div className="dwp-layout-demo-block">
      <Typography.Text type="secondary" role="status">
        Đang dựng {list.rendered} / {DEMO_ROWS.toLocaleString('vi-VN')} hàng
      </Typography.Text>
      <div
        ref={ref}
        className="dwp-scroll dwp-layout-demo-frame"
        role="grid"
        aria-label="Danh sách ảo hóa"
        aria-rowcount={DEMO_ROWS}
        tabIndex={0}
      >
        <div className="dwp-windowed-total" style={{ height: list.totalHeight }}>
          <div
            className="dwp-windowed-rows"
            style={{ transform: `translateY(${list.offsetTop}px)` }}
          >
            {Array.from({ length: list.end - list.start }, (_, offset) => {
              const index = list.start + offset;
              return (
                <div
                  key={index}
                  role="row"
                  aria-rowindex={index + 1}
                  className="dwp-windowed-row"
                  style={{ height: DEMO_ROW_HEIGHT }}
                >
                  <span role="gridcell">Hàng {index + 1}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Gallery examples of the page frame, panels, tabs, master-detail split and windowed list. */
export function LayoutDemo() {
  const [tab, setTab] = useState(DEMO_TABS[0] ?? '');
  return (
    <div className="dwp-layout-demo">
      <div className="dwp-gallery-example">
        <Typography.Title level={3}>Page · PageBar · Tray</Typography.Title>
        <div className="dwp-layout-demo-frame dwp-layout-demo-page">
          <Page
            title="Dự án"
            summary="340 project · 2 bộ lọc"
            description="Mô tả trang nằm sau nút dấu hỏi, không chiếm một dòng."
            actions={<Button type="primary">Nhập project</Button>}
            tray={<Input aria-label="Tìm trong ví dụ" placeholder="Tìm…" allowClear />}
            trayKey="gallery-demo"
            trayLabel="Công cụ của ví dụ"
            trayCount={2}
            bodyId={null}
          >
            <Typography.Paragraph>
              Nội dung cuộn trong thân trang; thanh 36px và hàng công cụ luôn cố định.
            </Typography.Paragraph>
            {Array.from({ length: 12 }, (_, index) => (
              <p key={index}>Dòng nội dung {index + 1}</p>
            ))}
          </Page>
        </div>
      </div>

      <div className="dwp-gallery-example">
        <Typography.Title level={3}>Panel</Typography.Title>
        <Panel title="Panel phẳng" actions={<Button size="small">Hành động</Button>}>
          Ngăn cách bằng đường kẻ, không lồng thẻ trong thẻ.
        </Panel>
        <Panel title="Panel dạng thẻ" variant="card" headingLevel={3}>
          Kiểu khung cũ của dwp-project-panel / dwp-exec-panel.
        </Panel>
      </div>

      <div className="dwp-gallery-example">
        <Typography.Title level={3}>TabStrip</Typography.Title>
        <TabStrip
          label="Ví dụ tab"
          idPrefix="gallery-tab"
          active={tab}
          onChange={setTab}
          tabs={DEMO_TABS.map((label, index) => ({
            key: label,
            label,
            ...(index === 4 ? { badge: 2 } : {}),
            ...(index === 3 ? { disabled: true } : {}),
          }))}
        />
      </div>

      <div className="dwp-gallery-example">
        <Typography.Title level={3}>MasterDetail (Splitter)</Typography.Title>
        <div className="dwp-layout-demo-frame dwp-layout-demo-split">
          <MasterDetail
            storageKey="gallery-demo"
            masterLabel="Danh sách ví dụ"
            detailLabel="Chi tiết ví dụ"
            master={<p>Danh sách: kéo thanh chia hoặc dùng phím mũi tên để đổi kích thước.</p>}
            detail={<p>Chi tiết: mỗi vùng có thanh cuộn riêng.</p>}
          />
        </div>
      </div>

      <div className="dwp-gallery-example">
        <Typography.Title level={3}>useWindowedList · useContainerSize</Typography.Title>
        <WindowedDemo />
      </div>
    </div>
  );
}
