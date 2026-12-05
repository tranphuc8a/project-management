import { useCallback, useEffect, useRef, useState } from 'react';
import { getRealtimeClient } from '../../api/realtime';
import { useRealtimeStatus } from '../../api/useRealtime';
import { InputQueue, shouldShowNotice } from '../../api/terminal-stream';
import { translate } from '../../i18n/translate';

/**
 * Keystrokes and size of one `tty` execution over the shared realtime socket
 * (`execution_input` / `execution_resize`, docs/14-executions-contract.md). The topic is already
 * subscribed by `useExecutionOutput` while the execution is active.
 *
 * - Input goes through an `InputQueue` (chunking + rate limit, like a terminal). If the socket is
 *   not open the queued keys are thrown away and the user is told: typing must never replay later.
 * - The size is remembered and sent again when the socket (re)connects or the execution starts
 *   running, because the server keeps the default 120x30 until it hears from the client.
 * - Nothing typed is ever logged or stored on this side either.
 */
export type TtyInput = {
  /** False when nothing was queued (typing is off). */
  send: (data: string) => boolean;
  sendResize: (cols: number, rows: number) => void;
  /** Short notice for a live region (keys dropped, socket down); null when there is none. */
  notice: string | null;
};

export function useTtyInput(executionId: string, enabled: boolean, running: boolean): TtyInput {
  const status = useRealtimeStatus();
  const [notice, setNotice] = useState<string | null>(null);
  const lastNotice = useRef<{ message: string; at: number } | null>(null);
  const queue = useRef<InputQueue | null>(null);
  const size = useRef<{ cols: number; rows: number } | null>(null);
  const topic = `execution:${executionId}`;

  const pushNotice = useCallback((message: string) => {
    const now = Date.now();
    if (!shouldShowNotice(lastNotice.current, message, now)) return;
    lastNotice.current = { message, at: now };
    setNotice(message);
  }, []);

  useEffect(() => {
    if (!enabled || !running) {
      queue.current = null;
      return undefined;
    }
    const next = new InputQueue({
      send: (chunk) => getRealtimeClient().send({ type: 'execution_input', topic, data: chunk }),
      onDrop: (reason) =>
        pushNotice(
          translate(reason === 'overflow' ? 'api.input.overflow' : 'api.input.lost'),
        ),
    });
    queue.current = next;
    setNotice(null);
    return () => {
      next.dispose();
      if (queue.current === next) queue.current = null;
    };
  }, [enabled, running, topic, pushNotice]);

  const postSize = useCallback(
    (cols: number, rows: number) =>
      getRealtimeClient().send({ type: 'execution_resize', topic, cols, rows }),
    [topic],
  );

  const sendResize = useCallback(
    (cols: number, rows: number) => {
      if (cols < 1 || rows < 1) return;
      size.current = { cols, rows };
      if (running) postSize(cols, rows);
    },
    [postSize, running],
  );

  // The size is announced again whenever the server could have missed it.
  // Deferred one tick: the topic is subscribed by a parent's effect that runs after this one.
  useEffect(() => {
    if (!running || status !== 'connected' || !size.current) return undefined;
    const timer = window.setTimeout(() => {
      if (size.current) postSize(size.current.cols, size.current.rows);
    }, 50);
    return () => window.clearTimeout(timer);
  }, [running, status, postSize]);

  const send = useCallback(
    (data: string) => {
      const current = queue.current;
      if (!current || data === '') return false;
      if (status !== 'connected') {
        pushNotice(translate('api.input.connecting'));
        return false;
      }
      return current.push(data);
    },
    [status, pushNotice],
  );

  return { send, sendResize, notice };
}
