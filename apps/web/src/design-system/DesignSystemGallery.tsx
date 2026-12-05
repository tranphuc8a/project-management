import {
  Alert,
  Button,
  Divider,
  Modal,
  Segmented,
  Space,
  Tag,
  Typography,
  theme as antdTheme,
} from 'antd';
import { useState } from 'react';
import { useDwpTheme } from './ThemeProvider';
import { EmptyState, ErrorState, LoadingState } from './StatePanel';
import { KeyHint } from './KeyHint';
import { StatusTag } from './StatusTag';
import { componentSpecs } from './component-specs';
import { LayoutDemo } from './LayoutDemo';
import { ListFieldsDemo, ListViewDemo, PanelResizeDemo } from './ListViewDemo';
import '../panels/panels.css';
import './ListView/list-view.css';

export function DesignSystemGallery() {
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const { mode, preference, density, reducedMotion, setPreference, setDensity, setReducedMotion } =
    useDwpTheme();
  const { token } = antdTheme.useToken();
  const paletteItems = [
    ['Nền ứng dụng', token.colorBgLayout],
    ['Bề mặt', token.colorBgContainer],
    ['Bề mặt nổi', token.colorBgElevated],
    ['Chữ chính', token.colorText],
    ['Chữ phụ', token.colorTextSecondary],
    ['Viền điều khiển', token.colorBorder],
    ['Primary', token.colorPrimary],
    ['Thành công', token.colorSuccess],
    ['Cảnh báo', token.colorWarning],
    ['Lỗi', token.colorError],
  ] as const;

  return (
    <div className="dwp-gallery">
      <div className="dwp-gallery-heading">
        <div>
          <Typography.Title level={1}>Design System</Typography.Title>
          <Typography.Text type="secondary">
            Token và trạng thái nền tảng DWP · không có dữ liệu sản phẩm.
          </Typography.Text>
        </div>
        <div className="dwp-gallery-controls" aria-label="Tùy chọn xem trước">
          <Segmented
            aria-label="Giao diện"
            value={preference}
            options={[
              { label: 'Theo hệ thống', value: 'system' },
              { label: 'Tối', value: 'dark' },
              { label: 'Sáng', value: 'light' },
            ]}
            onChange={(value) => setPreference(value as typeof preference)}
          />
          <Segmented
            aria-label="Mật độ"
            value={density}
            options={[
              { label: 'Gọn', value: 'compact' },
              { label: 'Thoáng', value: 'comfortable' },
            ]}
            onChange={(value) => setDensity(value as typeof density)}
          />
          <Button
            size="small"
            aria-pressed={reducedMotion}
            onClick={() => setReducedMotion(!reducedMotion)}
          >
            {reducedMotion ? 'Chuyển động giảm: bật' : 'Chuyển động giảm: tắt'}
          </Button>
        </div>
      </div>

      <section className="dwp-gallery-section" aria-labelledby="gallery-token-heading">
        <Typography.Title level={2} id="gallery-token-heading">
          Token màu · {mode}
        </Typography.Title>
        <div className="dwp-token-grid">
          {paletteItems.map(([label, color]) => (
            <div className="dwp-token-swatch" key={label}>
              <span
                className="dwp-token-color"
                style={{ backgroundColor: color }}
                aria-hidden="true"
              />
              <span className="dwp-token-swatch-label">{label}</span>
              <code>{color}</code>
            </div>
          ))}
        </div>
        <div className="dwp-token-meta">
          <span>
            Font UI: <code>{token.fontFamily}</code>
          </span>
          <span>
            Font code: <code>{token.fontFamilyCode}</code>
          </span>
          <span>
            Control: <code>{token.controlHeight}px</code>
          </span>
          <span>
            Radius: <code>{token.borderRadius}px</code>
          </span>
        </div>
      </section>

      <section className="dwp-gallery-section" aria-labelledby="gallery-components-heading">
        <Typography.Title level={2} id="gallery-components-heading">
          Component dùng chung
        </Typography.Title>
        <div className="dwp-gallery-example">
          <Typography.Title level={3}>StatusTag · execution</Typography.Title>
          <Space wrap>
            {(
              [
                'Pending',
                'Queued',
                'Starting',
                'Running',
                'Succeeded',
                'Failed',
                'Cancelled',
                'TimedOut',
              ] as const
            ).map((state) => (
              <StatusTag key={state} kind="execution" state={state} />
            ))}
          </Space>
          <Divider />
          <Typography.Title level={3}>Variants · process/service</Typography.Title>
          <Space wrap>
            <StatusTag kind="process" state="Orphan" variant="dot" />
            <StatusTag kind="service" state="Ready" variant="tag" size="md" />
            <StatusTag kind="service" state="Blocked" variant="icon" />
            <Tag>antd Tag nguyên bản</Tag>
            <span>
              Phím tắt <KeyHint keys="mod+k" />
            </span>
          </Space>
        </div>
        <div className="dwp-gallery-state-grid">
          <div className="dwp-gallery-example">
            <Typography.Title level={3}>Loading</Typography.Title>
            <LoadingState label="Đang tải ví dụ" />
          </div>
          <div className="dwp-gallery-example">
            <Typography.Title level={3}>Empty</Typography.Title>
            <EmptyState
              title="Chưa có nội dung"
              description="Mô tả trạng thái rỗng và bước tiếp theo."
              compact
            />
          </div>
          <div className="dwp-gallery-example">
            <Typography.Title level={3}>Error / Offline</Typography.Title>
            <ErrorState
              title="Không thể kết nối"
              description="Backend chưa được kết nối trong nền tảng T013."
              code="OFFLINE"
            />
          </div>
        </div>
      </section>

      <section className="dwp-gallery-section" aria-labelledby="gallery-layout-heading">
        <Typography.Title level={2} id="gallery-layout-heading">
          Khung trang và bố cục
        </Typography.Title>
        <LayoutDemo />
      </section>

      <section className="dwp-gallery-section" aria-labelledby="gallery-lists-heading">
        <Typography.Title level={2} id="gallery-lists-heading">
          Danh sách và bảng công cụ
        </Typography.Title>
        <ListViewDemo />
        <ListFieldsDemo />
        <PanelResizeDemo />
      </section>

      <section className="dwp-gallery-section" aria-labelledby="gallery-feedback-heading">
        <Typography.Title level={2} id="gallery-feedback-heading">
          Feedback và focus
        </Typography.Title>
        <Alert type="info" showIcon title="Thông báo trạng thái không phụ thuộc vào màu sắc." />
        <div className="dwp-gallery-actions">
          <Button type="primary">Primary</Button>
          <Button>Secondary</Button>
          <Button disabled>Disabled</Button>
          <Button danger>Danger</Button>
          <span className="dwp-focus-demo" tabIndex={0}>
            Tab để kiểm tra focus ring
          </span>
        </div>
      </section>

      <section className="dwp-gallery-section" aria-labelledby="gallery-recovery-heading">
        <Typography.Title level={2} id="gallery-recovery-heading">
          Prevention và recovery
        </Typography.Title>
        <Typography.Text type="secondary">
          Ví dụ tương tác này chỉ minh họa confirm và undo; không thay đổi dữ liệu.
        </Typography.Text>
        <div className="dwp-gallery-actions">
          <Button danger onClick={() => setConfirmationOpen(true)}>
            Mô phỏng thao tác cần xác nhận
          </Button>
          {recoveryAvailable ? (
            <Alert
              type="success"
              showIcon
              title="Ví dụ đã xác nhận; có thể hoàn tác trạng thái minh họa."
              action={
                <Button size="small" onClick={() => setRecoveryAvailable(false)}>
                  Hoàn tác
                </Button>
              }
            />
          ) : null}
        </div>
        <Modal
          title="Xác nhận ví dụ"
          open={confirmationOpen}
          okText="Xác nhận"
          cancelText="Hủy"
          cancelButtonProps={{ autoFocus: true }}
          onCancel={() => setConfirmationOpen(false)}
          onOk={() => {
            setConfirmationOpen(false);
            setRecoveryAvailable(true);
          }}
        >
          Ví dụ này không thay đổi dữ liệu thật. Hãy kiểm tra hệ quả trước khi xác nhận.
        </Modal>
      </section>

      <section className="dwp-gallery-section" aria-labelledby="gallery-specs-heading">
        <Typography.Title level={2} id="gallery-specs-heading">
          Component specs
        </Typography.Title>
        <div className="dwp-spec-list">
          {componentSpecs.map((spec) => (
            <article className="dwp-spec-item" key={spec.name}>
              <Typography.Title level={3}>{spec.name}</Typography.Title>
              <dl>
                <div>
                  <dt>Mục đích</dt>
                  <dd>{spec.purpose}</dd>
                </div>
                <div>
                  <dt>Props</dt>
                  <dd>
                    <code>{spec.props}</code>
                  </dd>
                </div>
                <div>
                  <dt>States</dt>
                  <dd>{spec.states}</dd>
                </div>
                <div>
                  <dt>Variants</dt>
                  <dd>{spec.variants}</dd>
                </div>
                <div>
                  <dt>A11y</dt>
                  <dd>{spec.accessibility}</dd>
                </div>
              </dl>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
