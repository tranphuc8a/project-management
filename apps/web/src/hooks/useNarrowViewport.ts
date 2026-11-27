import { useEffect, useState } from 'react';

/** True while the viewport is at most `maxWidth` px wide (tables become card lists). */
export function useNarrowViewport(maxWidth = 768): boolean {
  const query = `(max-width: ${maxWidth}px)`;
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setNarrow(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return narrow;
}
