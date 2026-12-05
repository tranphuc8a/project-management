import { forwardRef, useId, useImperativeHandle, useRef } from 'react';
import { Button, Switch } from 'antd';
import { useT } from '../../i18n';
import { labelTable } from '../../i18n/labels';
import { TTY_KEYS, type TtyKey, type TtyKeyId } from './tty-model';
import './executions.css';

/**
 * Controls of an interactive ("Run in Terminal") execution: the "Allow input" switch (off by
 * default, so stray keys or a screen reader never reach the program) and a bar of keys that are
 * awkward to type in a browser (Ctrl+C, Tab, Esc, arrows). The keys work only while input is on.
 */

const KEY_LABEL = labelTable<TtyKeyId>({
  ctrlC: 'tty.key.ctrlC',
  ctrlD: 'tty.key.ctrlD',
  ctrlL: 'tty.key.ctrlL',
  ctrlZ: 'tty.key.ctrlZ',
  enter: 'tty.key.enter',
  tab: 'tty.key.tab',
  esc: 'tty.key.esc',
  up: 'tty.key.up',
  down: 'tty.key.down',
  left: 'tty.key.left',
  right: 'tty.key.right',
});

const KEY_ARIA = labelTable<TtyKeyId>({
  ctrlC: 'tty.key.ctrlC.aria',
  ctrlD: 'tty.key.ctrlD.aria',
  ctrlL: 'tty.key.ctrlL.aria',
  ctrlZ: 'tty.key.ctrlZ.aria',
  enter: 'tty.key.enter.aria',
  tab: 'tty.key.tab.aria',
  esc: 'tty.key.esc.aria',
  up: 'tty.key.up.aria',
  down: 'tty.key.down.aria',
  left: 'tty.key.left.aria',
  right: 'tty.key.right.aria',
});

export type TtyInputBarHandle = {
  /** Moves keyboard focus to the "Allow input" switch (the way out of the terminal). */
  focusToggle(): void;
};

type Props = {
  allowInput: boolean;
  /** `fromPointer` is true when the switch was clicked (the terminal may take focus then). */
  onAllowInputChange: (allow: boolean, fromPointer: boolean) => void;
  onKey: (key: TtyKey) => void;
  /** A short notice (keys dropped, socket down), announced politely. */
  notice: string | null;
};

export const TtyInputBar = forwardRef<TtyInputBarHandle, Props>(function TtyInputBar(props, ref) {
  const { t } = useT();
  const id = useId();
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  useImperativeHandle(ref, () => ({ focusToggle: () => toggleRef.current?.focus() }), []);
  const stateId = `${id}-state`;
  return (
    <div className="dwp-tty-bar">
      <div className="dwp-tty-toggle">
        <Switch
          ref={toggleRef}
          id={`${id}-switch`}
          size="small"
          checked={props.allowInput}
          aria-describedby={stateId}
          onChange={(checked, event) =>
            props.onAllowInputChange(
              checked,
              'detail' in event && typeof event.detail === 'number' && event.detail > 0,
            )
          }
        />
        <label htmlFor={`${id}-switch`}>{t('tty.input.toggle')}</label>
        <span id={stateId} className="dwp-tty-state">
          {props.allowInput ? t('tty.input.on') : t('tty.input.off')}
        </span>
      </div>
      <div className="dwp-tty-keys" role="group" aria-label={t('tty.keys.label')}>
        {TTY_KEYS.map((key) => (
          <Button
            key={key.id}
            size="small"
            disabled={!props.allowInput}
            aria-label={KEY_ARIA[key.id]}
            onClick={() => props.onKey(key)}
          >
            {KEY_LABEL[key.id]}
          </Button>
        ))}
      </div>
      <Button
        size="small"
        disabled={!props.allowInput}
        aria-label={t('tty.leave.aria')}
        onClick={() => toggleRef.current?.focus()}
      >
        {t('tty.leave')}
      </Button>
      <span className="dwp-visually-hidden" role="status">
        {props.notice ?? ''}
      </span>
    </div>
  );
});
