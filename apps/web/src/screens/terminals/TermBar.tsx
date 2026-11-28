import { Button, InputNumber, Popover, Select, Switch, Tooltip, Typography } from 'antd';
import { PlusOutlined, SettingOutlined, ToolOutlined } from '@ant-design/icons';
import type { TerminalSessionDto } from '@dwp/contracts';
import { useT } from '../../i18n';
import { SessionTabs } from './SessionTabs';
import {
  FONT_SIZE_RANGE,
  SCROLLBACK_RANGE,
  SPLIT_KINDS,
  splitLabel,
  splitShortLabel,
  type SplitKind,
  type TerminalSettings,
} from './terminal-model';

type Props = {
  sessions: TerminalSessionDto[];
  activeId: string | null;
  paneOf: ReadonlyMap<string, number>;
  narrow: boolean;
  split: SplitKind;
  settings: TerminalSettings;
  renamePending: boolean;
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => Promise<void>;
  onClose: (session: TerminalSessionDto) => void;
  onNew: () => void;
  onSplit: (split: SplitKind) => void;
  onProfiles: () => void;
  onSettings: (settings: TerminalSettings) => void;
};

function DisplaySettings({
  settings,
  onChange,
}: {
  settings: TerminalSettings;
  onChange: (settings: TerminalSettings) => void;
}) {
  const { t } = useT();
  return (
    <div className="dwp-term-settings">
      <label className="dwp-term-setting">
        <span>{t('terminals.display.scrollback')}</span>
        <InputNumber
          min={SCROLLBACK_RANGE.min}
          max={SCROLLBACK_RANGE.max}
          step={500}
          value={settings.scrollback}
          aria-label={t('terminals.display.scrollbackAria')}
          onChange={(value) => value !== null && onChange({ ...settings, scrollback: value })}
        />
      </label>
      <label className="dwp-term-setting">
        <span>{t('terminals.display.fontSize')}</span>
        <InputNumber
          min={FONT_SIZE_RANGE.min}
          max={FONT_SIZE_RANGE.max}
          value={settings.fontSize}
          aria-label={t('terminals.display.fontSizeAria')}
          onChange={(value) => value !== null && onChange({ ...settings, fontSize: value })}
        />
      </label>
      <label className="dwp-term-setting">
        <span>{t('terminals.display.copyOnSelect')}</span>
        <Switch
          checked={settings.copyOnSelect}
          aria-label={t('terminals.display.copyOnSelect')}
          onChange={(checked) => onChange({ ...settings, copyOnSelect: checked })}
        />
      </label>
      <label className="dwp-term-setting">
        <span>{t('terminals.display.screenReader')}</span>
        <Switch
          checked={settings.screenReaderMode}
          aria-label={t('terminals.display.screenReaderAria')}
          onChange={(checked) => onChange({ ...settings, screenReaderMode: checked })}
        />
      </label>
      <Typography.Text type="secondary">{t('terminals.display.screenReaderNote')}</Typography.Text>
    </div>
  );
}

/**
 * The one 36px row of the screen (docs/design/10 §E1): session tabs on the left, then new
 * terminal, split, profiles and display settings. It is not in the PageBar (which Focus hides), so
 * every action stays reachable in Focus; it keeps room on the right for the Focus exit pill.
 */
export function TermBar({
  sessions,
  activeId,
  paneOf,
  narrow,
  split,
  settings,
  renamePending,
  onSelect,
  onRename,
  onClose,
  onNew,
  onSplit,
  onProfiles,
  onSettings,
}: Props) {
  const { t } = useT();
  return (
    <div className="dwp-termbar">
      {sessions.length > 0 ? (
        <SessionTabs
          sessions={sessions}
          activeId={activeId}
          paneOf={paneOf}
          narrow={narrow}
          renamePending={renamePending}
          onSelect={onSelect}
          onRename={onRename}
          onClose={onClose}
        />
      ) : (
        <span className="dwp-termbar-spacer" />
      )}
      <div className="dwp-termbar-actions" role="toolbar" aria-label={t('terminals.bar.aria')}>
        <Tooltip title={t('terminals.bar.new')}>
          <Button
            type="primary"
            size="small"
            icon={<PlusOutlined aria-hidden="true" />}
            aria-label={t('terminals.bar.new')}
            onClick={onNew}
          />
        </Tooltip>
        {narrow ? null : (
          <Select<SplitKind>
            className="dwp-term-split-select"
            size="small"
            aria-label={t('terminals.bar.split')}
            value={split}
            popupMatchSelectWidth={false}
            optionLabelProp="short"
            onChange={onSplit}
            options={SPLIT_KINDS.map((kind) => ({
              value: kind,
              label: splitLabel(kind),
              short: splitShortLabel(kind),
            }))}
          />
        )}
        <Tooltip title={t('terminals.bar.profiles')}>
          <Button
            size="small"
            icon={<ToolOutlined aria-hidden="true" />}
            aria-label={t('terminals.bar.profiles')}
            onClick={onProfiles}
          />
        </Tooltip>
        <Popover
          trigger="click"
          placement="bottomRight"
          title={t('terminals.bar.displayTitle')}
          content={<DisplaySettings settings={settings} onChange={onSettings} />}
        >
          <Button
            size="small"
            icon={<SettingOutlined aria-hidden="true" />}
            aria-label={t('terminals.bar.display')}
          />
        </Popover>
      </div>
    </div>
  );
}
