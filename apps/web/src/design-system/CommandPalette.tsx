import { useEffect, useMemo, useState } from 'react';
import { Empty, Input, Modal, Typography } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useT } from '../i18n';
import { KeyHint } from './KeyHint';

export type PaletteCommand = {
  id: string;
  title: string;
  description?: string;
  keywords?: string[];
  shortcut?: string[];
  run: () => void;
};

export type CommandPaletteProps = {
  open: boolean;
  commands: PaletteCommand[];
  onClose: () => void;
};

function matches(command: PaletteCommand, query: string): boolean {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = [command.title, command.description ?? '', ...(command.keywords ?? [])]
    .join(' ')
    .toLocaleLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function CommandPalette({ open, commands, onClose }: CommandPaletteProps) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const results = useMemo(
    () => commands.filter((command) => matches(command, query)),
    [commands, query],
  );

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex((index) => Math.min(index, Math.max(0, results.length - 1)));
  }, [results.length]);

  const runActive = () => {
    const command = results[activeIndex];
    if (!command) return;
    onClose();
    command.run();
  };

  return (
    <Modal
      className="dwp-command-modal"
      title={<span id="dwp-command-title">{t('palette.title')}</span>}
      open={open}
      onCancel={onClose}
      footer={null}
      width="min(var(--dwp-palette-width), calc(100vw - var(--dwp-space-8)))"
      destroyOnHidden
      mask={{ closable: true }}
    >
      <div className="dwp-command-content">
        <Input
          autoFocus
          size="large"
          prefix={<SearchOutlined aria-hidden="true" />}
          placeholder={t('palette.placeholder')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActiveIndex((index) => Math.min(index + 1, results.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveIndex((index) => Math.max(0, index - 1));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              runActive();
            }
          }}
          role="combobox"
          aria-label={t('palette.search')}
          aria-expanded={open}
          aria-controls="dwp-command-results"
          aria-activedescendant={
            results[activeIndex] ? `dwp-command-${results[activeIndex].id}` : undefined
          }
        />
        <div className="dwp-command-result-count" aria-live="polite">
          {t('palette.count', { n: results.length })}
        </div>
        {results.length ? (
          <div
            id="dwp-command-results"
            className="dwp-command-list"
            role="listbox"
            aria-label={t('palette.results')}
          >
            {results.map((command, index) => (
              <button
                id={`dwp-command-${command.id}`}
                key={command.id}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                className={`dwp-command-option${index === activeIndex ? ' is-active' : ''}`}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => {
                  onClose();
                  command.run();
                }}
              >
                <span className="dwp-command-option-copy">
                  <Typography.Text strong>{command.title}</Typography.Text>
                  {command.description ? (
                    <Typography.Text type="secondary">{command.description}</Typography.Text>
                  ) : null}
                </span>
                {command.shortcut ? <KeyHint keys={command.shortcut} /> : null}
              </button>
            ))}
          </div>
        ) : (
          <Empty
            className="dwp-command-empty"
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('palette.empty', { query })}
          />
        )}
        <div className="dwp-command-footer">
          <span>
            <KeyHint keys={['↑', '↓']} /> {t('palette.hint.select')}
          </span>
          <span>
            <KeyHint keys={['Enter']} /> {t('palette.hint.open')}
          </span>
          <span>
            <KeyHint keys={['Esc']} /> {t('palette.hint.close')}
          </span>
        </div>
      </div>
    </Modal>
  );
}
