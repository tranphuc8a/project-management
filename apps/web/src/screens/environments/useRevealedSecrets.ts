import { useCallback, useEffect, useState } from 'react';
import {
  pruneRevealed,
  REVEAL_TTL_MS,
  withoutRevealed,
  withRevealed,
  type RevealedMap,
} from './env-model';

/**
 * Plaintext of revealed secrets, held in component state only: never in the query cache, in
 * storage or in the URL. Each value hides itself after `ttlMs`, when the tab is hidden and when
 * the component unmounts (leaving the profile, the tab or the page).
 */
export function useRevealedSecrets(ttlMs = REVEAL_TTL_MS) {
  const [revealed, setRevealed] = useState<RevealedMap>({});
  const [now, setNow] = useState(() => Date.now());
  const active = Object.keys(revealed).length > 0;

  useEffect(() => {
    if (!active) return undefined;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      setRevealed((map) => pruneRevealed(map, current));
    }, 500);
    return () => window.clearInterval(timer);
  }, [active]);

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') setRevealed({});
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);

  const reveal = useCallback(
    (id: string, value: string) => {
      const current = Date.now();
      setNow(current);
      setRevealed((map) => withRevealed(map, id, value, current, ttlMs));
    },
    [ttlMs],
  );
  const hide = useCallback((id: string) => setRevealed((map) => withoutRevealed(map, id)), []);
  const hideAll = useCallback(() => setRevealed({}), []);

  return { revealed, now, reveal, hide, hideAll };
}
