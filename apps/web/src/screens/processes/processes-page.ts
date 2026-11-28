// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type ProcessesPage = { title: string; description: string };

export function processesPage(): ProcessesPage {
  return {
    title: 'Processes',
    description: 'Process do portal quản lý và (khi cần) mọi process của máy; dừng an toàn.',
  };
}

/** `?pid=123` opens that process's detail; anything else is ignored. */
export function pidFromSearch(search: string): number | undefined {
  const value = new URLSearchParams(search).get('pid');
  if (!value || !/^\d+$/.test(value)) return undefined;
  const pid = Number(value);
  return pid >= 1 && pid <= 4_194_304 ? pid : undefined;
}
