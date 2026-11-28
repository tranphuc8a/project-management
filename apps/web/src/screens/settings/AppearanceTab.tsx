import { Radio, Switch, Typography } from 'antd';
import { useDwpTheme } from '../../design-system';
import type { Density, ThemePreference } from '../../design-system';
import './settings.css';

/** Theme, density and motion. Applied at once and kept in this browser (not in the portal data). */
export function AppearanceTab() {
  const { preference, setPreference, density, setDensity, reducedMotion, setReducedMotion } =
    useDwpTheme();
  return (
    <section className="dwp-exec-panel" aria-labelledby="appearance-heading">
      <Typography.Title level={2} id="appearance-heading" className="dwp-exec-heading">
        Giao diện
      </Typography.Title>
      <div className="dwp-set-field">
        <span id="theme-label" className="dwp-set-label">
          Chủ đề
        </span>
        <Radio.Group
          optionType="button"
          buttonStyle="solid"
          aria-labelledby="theme-label"
          value={preference}
          onChange={(event) => setPreference(event.target.value as ThemePreference)}
          options={[
            { value: 'system', label: 'Theo hệ thống' },
            { value: 'light', label: 'Sáng' },
            { value: 'dark', label: 'Tối' },
          ]}
        />
      </div>
      <div className="dwp-set-field">
        <span id="density-label" className="dwp-set-label">
          Mật độ
        </span>
        <Radio.Group
          optionType="button"
          buttonStyle="solid"
          aria-labelledby="density-label"
          value={density}
          onChange={(event) => setDensity(event.target.value as Density)}
          options={[
            { value: 'compact', label: 'Gọn' },
            { value: 'comfortable', label: 'Thoáng' },
          ]}
        />
      </div>
      <div className="dwp-set-field">
        <Switch checked={reducedMotion} onChange={setReducedMotion} aria-label="Giảm chuyển động" />
        <span>Giảm chuyển động (tắt hiệu ứng xoay, nhấp nháy)</span>
      </div>
      <Typography.Text type="secondary">
        Thiết lập này lưu trong trình duyệt. Một profile ứng dụng có thể đặt chủ đề và mật độ khi
        được kích hoạt.
      </Typography.Text>
    </section>
  );
}
