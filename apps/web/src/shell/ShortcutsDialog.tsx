import { Modal } from 'antd';
import { KeyHint } from '../design-system';
import { useT } from '../i18n';
import type { MessageKey } from '../i18n/types';
import { VIEW_SHORTCUT_KEYS } from './view-mode';

type ShortcutKey = Extract<MessageKey, `shortcuts.${string}`>;
type Row = { id: string; label: ShortcutKey; keys: string[] };
type Group = { id: string; title: ShortcutKey; rows: Row[] };

// One list, so the sheet cannot drift from what the screens listen for. Shortcuts are fixed in
// code today: there is no per-user remapping (see the note at the bottom of the sheet).
const GROUPS: Group[] = [
  {
    id: 'global',
    title: 'shortcuts.group.global',
    rows: [
      { id: 'palette', label: 'shortcuts.palette', keys: ['Ctrl', 'K'] },
      { id: 'sidebar', label: 'shortcuts.sidebar', keys: ['Ctrl', 'B'] },
      { id: 'goto', label: 'shortcuts.goto', keys: ['G', '…'] },
      { id: 'tray', label: 'shortcuts.tray', keys: ['Ctrl', 'Shift', 'L'] },
      { id: 'help', label: 'shortcuts.help', keys: ['?'] },
    ],
  },
  {
    id: 'view',
    title: 'shortcuts.group.view',
    rows: [
      { id: 'focus', label: 'shortcuts.focus', keys: VIEW_SHORTCUT_KEYS.focus },
      { id: 'fullscreen', label: 'shortcuts.fullscreen', keys: VIEW_SHORTCUT_KEYS.fullscreen },
      { id: 'esc', label: 'shortcuts.escFocus', keys: ['Esc'] },
    ],
  },
  {
    id: 'panel',
    title: 'shortcuts.group.panel',
    rows: [
      { id: 'panelToggle', label: 'shortcuts.panelToggle', keys: ['Ctrl', '`'] },
      { id: 'panelMax', label: 'shortcuts.panelMaximize', keys: ['Ctrl', 'Shift', '`'] },
    ],
  },
  {
    id: 'terminal',
    title: 'shortcuts.group.terminal',
    rows: [
      { id: 'copy', label: 'shortcuts.termCopy', keys: ['Ctrl', 'Shift', 'C'] },
      { id: 'paste', label: 'shortcuts.termPaste', keys: ['Ctrl', 'Shift', 'V'] },
      { id: 'search', label: 'shortcuts.termSearch', keys: ['Ctrl', 'Shift', 'S'] },
      { id: 'leave', label: 'shortcuts.termLeave', keys: ['Ctrl', 'Shift', 'M'] },
      { id: 'pane', label: 'shortcuts.termPane', keys: ['Ctrl', 'Shift', '←/→'] },
    ],
  },
  {
    id: 'output',
    title: 'shortcuts.group.output',
    rows: [
      { id: 'outSearch', label: 'shortcuts.outSearch', keys: ['Ctrl', 'Shift', 'S'] },
      { id: 'outClear', label: 'shortcuts.outClear', keys: ['Ctrl', 'L'] },
      { id: 'outCopy', label: 'shortcuts.outCopy', keys: ['Ctrl', 'Shift', 'C'] },
    ],
  },
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT();
  return (
    <Modal
      className="dwp-shortcuts-modal"
      open={open}
      onCancel={onClose}
      footer={null}
      title={t('shortcuts.title')}
      destroyOnHidden
    >
      {GROUPS.map((group) => (
        <section
          key={group.id}
          className="dwp-shortcuts-group"
          aria-labelledby={`shortcuts-${group.id}`}
        >
          <h3 id={`shortcuts-${group.id}`} className="dwp-shortcuts-heading">
            {t(group.title)}
          </h3>
          <dl className="dwp-shortcuts-list">
            {group.rows.map((row) => (
              <div key={row.id} className="dwp-shortcuts-row">
                <dt>{t(row.label)}</dt>
                <dd>
                  <KeyHint keys={row.keys} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <p className="dwp-shortcuts-note">{t('shortcuts.rebindNote')}</p>
    </Modal>
  );
}
